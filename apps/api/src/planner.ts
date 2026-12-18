import { and, asc, count, eq, gt, gte, inArray, isNotNull, isNull, like, lte, schema, sql, type Db } from "@social/db";
import { findPlatform, GATEWAYS } from "@social/platforms/catalog";
import { fromLocal } from "./next-time.ts";
import { addNotice } from "./notices.ts";
import type { PlanLimits, PlanStore } from "./plans.ts";
import { PostRequestError, type PostStore } from "./posts.ts";
import { hasAiKey, NO_KEY, TOO_FEW_ITEMS, type ReviewStore } from "./reviews.ts";
import type { PostingSettings, Schedule } from "./schedule.ts";

const { connections, notices, plans, posts, postTargets, reviews, reviewSettings } = schema;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Never two messages about approving within this time. */
const QUIET_HOURS = 20;
/** When something is missing, look again soon: the user may be adding it right now. */
const MISSING_MS = 5 * 60_000;
const BATCH = 500;
/** How early to warn that a connection the user has to renew by hand runs out. */
const EXPIRY_WARNING_DAYS = 7;
const RENEWED_BY_HAND: string[] = GATEWAYS.filter((gateway) => "renewedByHand" in gateway).map(({ id }) => id);

export interface PlanInput extends Omit<PostingSettings, "paused"> {
  /** Null means until the user stops it. */
  days: number | null;
  mix: schema.SourceMix;
  remind: boolean;
}

type Work = { id: string; userId: string }[];
const plural = (total: number, one: string, many = `${one}s`) => `${total} ${total === 1 ? one : many}`;

/** Keeps a user's calendar filled: drafts ahead of time, reminders before an empty slot, and alerts when something fails. */
export function createPlanner(options: {
  db: Db;
  store: PlanStore;
  posts: PostStore;
  reviews: ReviewStore;
  schedule: Schedule;
  limits: PlanLimits;
}) {
  const { db, store, schedule, limits } = options;

  async function show(userId: string, at: Date) {
    const { timeZone } = await schedule.getSettings(userId);
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone,
    }).format(at);
  }

  /** The first posts of a plan are prepared as soon as there are drafts, not at the next weekly review. */
  async function startFirstReview(userId: string, startedAt: Date, now: Date): Promise<Work> {
    if (!(await options.reviews.getSettings(userId)).enabled) return [];
    const [earlier] = await db.select({ id: reviews.id }).from(reviews).where(and(eq(reviews.userId, userId), gte(reviews.createdAt, startedAt))).limit(1);
    if (earlier) return [];
    try {
      return (await options.reviews.start(userId, now)).toWrite;
    } catch (error) {
      if (!(error instanceof PostRequestError)) throw error;
      return [];
    }
  }

  /** Writes new drafts until enough are ready. Returns the ones to write. */
  async function fill(userId: string, now = new Date()): Promise<Work> {
    const plan = await store.get(userId);
    if (!plan) return [];
    let problem: string | null = null;
    let work: Work = [];
    let ready = 0;
    let failed = 0;
    if (await hasAiKey(db, userId)) {
      failed = await options.posts.clearFailed(userId);
      ready = (await options.posts.listOpen(userId)).filter(({ writing }) => writing !== "failed").length;
      // Near the end of a plan, fewer are needed.
      const free = await schedule.freeTimes(userId, { now, until: plan.endsAt, max: limits.draftsAhead });
      const missing = free.length - ready;
      if (missing > 0) {
        try {
          const started = await options.posts.start(userId, { count: missing, mix: plan.mix });
          work = started.map(({ id }) => ({ id, userId }));
          if (started.length < missing) problem = TOO_FEW_ITEMS;
        } catch (error) {
          if (!(error instanceof PostRequestError)) throw error;
          problem = error.message;
        }
      }
    } else problem = NO_KEY;

    // After a failure it waits a full day, so a broken key isn't called all the time.
    const waitMs = problem && failed === 0 ? MISSING_MS : limits.fillHours * HOUR_MS;
    await db.update(plans).set({ problem, nextFillAt: new Date(now.getTime() + waitMs) }).where(eq(plans.userId, userId));
    if (ready + work.length > 0) work.push(...(await startFirstReview(userId, plan.startedAt, now)));
    // Someone who just started is still setting up, and sees it on the page.
    if (problem && now.getTime() - plan.startedAt.getTime() > HOUR_MS) {
      const soon = await schedule.freeTimes(userId, { now, until: new Date(Math.min(now.getTime() + 7 * DAY_MS, plan.endsAt?.getTime() ?? Infinity)) });
      // Not worth a message while there's enough for the coming week.
      if (soon.length > ready + work.length) {
        await addNotice(db, {
          userId, key: `short:${Math.floor(now.getTime() / (7 * DAY_MS))}:${problem}`, title: "Your plan needs more to post",
          text: `${plural(soon.length - ready - work.length, "time")} in the next 7 days ${soon.length - ready - work.length === 1 ? "has" : "have"} no post yet. ${problem}`,
          path: "/calendar",
        });
      }
    }
    return work;
  }

  async function remove(userId: string, where = eq(plans.userId, userId)) {
    return db.transaction(async (tx) => {
      const [plan] = await tx.delete(plans).where(where).returning();
      if (plan?.startedReviews) {
        await tx.update(reviewSettings).set({ enabled: false, nextAt: null }).where(eq(reviewSettings.userId, userId));
      }
      return plan ?? null;
    });
  }

  return {
    get: store.get,
    fill,

    /** Starts a plan or changes the running one. Returns the drafts to write. */
    async save(userId: string, { days, mix, remind, ...times }: PlanInput, now = new Date()): Promise<Work> {
      const weekly = times.weekdays.length * times.times.length;
      if (weekly > limits.maxWeekly) {
        throw new PostRequestError(`That's ${weekly} posts a week. A plan can have up to ${limits.maxWeekly}.`);
      }
      const running = await store.get(userId);
      const startedAt = running?.startedAt ?? now;
      const endsAt = days === null ? null : new Date(startedAt.getTime() + days * DAY_MS);
      if (endsAt && endsAt <= now) throw new PostRequestError("With that many days, your plan would already be over. Choose more.");

      const { paused } = await schedule.getSettings(userId);
      const review = await options.reviews.getSettings(userId);
      await schedule.saveSettings(userId, { ...times, paused }, now);
      // Someone who switched the review off during a plan did that on purpose.
      const enabled = running ? review.enabled : true;
      await options.reviews.saveSettings(userId, { ...review, enabled, timeZone: times.timeZone }, now);
      const values = { endsAt, mix, remind, nextFillAt: new Date(now.getTime() + limits.fillHours * HOUR_MS) };
      await db
        .insert(plans)
        .values({ userId, startedAt, startedReviews: !review.enabled, ...values })
        .onConflictDoUpdate({ target: plans.userId, set: { ...values, updatedAt: now } });

      return fill(userId, now);
    },

    /** Posts that are already approved still go out. */
    stop: async (userId: string) => (await remove(userId)) !== null,

    /**
     * One month of posts, with a week on both sides. Posts without a time are
     * shown where they'd go if everything is approved in order.
     */
    async calendar(userId: string, month: string, now = new Date()) {
      const { timeZone } = await schedule.getSettings(userId);
      const first = fromLocal(`${month}-01T00:00`, timeZone)!;
      const from = new Date(first.getTime() - 7 * DAY_MS);
      const to = new Date(first.getTime() + 38 * DAY_MS);
      const plan = await store.get(userId);
      const until = plan?.endsAt && plan.endsAt < to ? plan.endsAt : to;

      const entry = (at: Date, state: string, post?: typeof posts.$inferSelect) => ({
        at, state, post: post ? { id: post.id, title: post.hook || post.body || null } : null,
      });
      const entries = (await schedule.between(userId, from, to)).map(({ post, statuses }) =>
        entry(
          post.publishAt!,
          statuses.length === 0 ? "planned" : statuses.includes("failed") ? "problem" : statuses.every((status) => status === "published") ? "posted" : "sending",
          post,
        ),
      );
      const open = (await options.posts.listOpen(userId)).filter(({ writing }) => writing !== "failed");
      for (const [index, at] of (await schedule.freeTimes(userId, { now, until })).entries()) {
        const post = open[index];
        if (at < from || (!post && !plan)) continue;
        entries.push(entry(at, !post ? "empty" : post.status === "draft" ? "draft" : "waiting", post));
      }
      return entries.sort((a, b) => a.at.getTime() - b.at.getTime());
    },

    /** How many posts went out since the plan started. */
    async sentSince(userId: string, since: Date) {
      const [row] = await db
        .select({ total: sql<number>`count(distinct ${postTargets.postId})::int` })
        .from(postTargets)
        .where(and(eq(postTargets.userId, userId), eq(postTargets.status, "published"), gte(postTargets.publishedAt, since)));
      return row!.total;
    },

    // --- For the worker. These cover every user. ---

    /** Tops up the drafts of each plan once a day, or sooner when something was missing. */
    async fillDue(now = new Date()): Promise<Work> {
      const due = await db.select({ userId: plans.userId }).from(plans).where(lte(plans.nextFillAt, now)).orderBy(asc(plans.nextFillAt)).limit(BATCH);
      const work: Work = [];
      for (const { userId } of due) {
        // Only one worker gets past this.
        const [claimed] = await db
          .update(plans)
          .set({ nextFillAt: new Date(now.getTime() + limits.fillHours * HOUR_MS) })
          .where(and(eq(plans.userId, userId), lte(plans.nextFillAt, now)))
          .returning({ userId: plans.userId });
        if (!claimed) continue;
        try {
          work.push(...(await fill(userId, now)));
        } catch (error) {
          // One user's problem must not stop the others.
          console.error("Could not fill a plan:", (error as Error).message);
        }
      }
      return work;
    },

    async endDue(now = new Date()) {
      const due = await db.select().from(plans).where(lte(plans.endsAt, now)).limit(BATCH);
      for (const { userId } of due) {
        const ended = await remove(userId, and(eq(plans.userId, userId), lte(plans.endsAt, now))!);
        if (!ended) continue;
        const sent = await this.sentSince(userId, ended.startedAt);
        await addNotice(db, {
          userId, key: `ended:${ended.startedAt.toISOString()}`, title: "Your plan is finished",
          text: `${plural(sent, "post")} went out. Start a new plan to keep posting. Posts you already approved still go out.`,
          path: "/calendar",
        });
      }
    },

    /** Posts are waiting for approval, and the next time to post comes close with nothing for it. */
    async remindDue(now = new Date()) {
      const quietSince = new Date(now.getTime() - QUIET_HOURS * HOUR_MS);
      let after = "";
      for (;;) {
        const page = await db
          .select({ userId: plans.userId, total: count() })
          .from(plans)
          .innerJoin(posts, and(eq(posts.userId, plans.userId), eq(posts.status, "awaiting_approval"), eq(posts.writing, "ready")))
          .where(and(eq(plans.remind, true), gt(plans.userId, after)))
          .groupBy(plans.userId)
          .orderBy(asc(plans.userId))
          .limit(BATCH);
        for (const { userId, total } of page) {
          if ((await schedule.getSettings(userId)).paused) continue;
          const [slot] = await schedule.freeTimes(userId, { now, until: new Date(now.getTime() + limits.remindHours * HOUR_MS), max: 1 });
          if (!slot) continue;
          const [review] = await db.select({ id: reviews.id }).from(reviews).where(and(eq(reviews.userId, userId), gt(reviews.readyAt, quietSince))).limit(1);
          const [reminded] = await db
            .select({ id: notices.id }).from(notices)
            .where(and(eq(notices.userId, userId), like(notices.key, "remind:%"), gt(notices.createdAt, quietSince))).limit(1);
          if (review || reminded) continue;
          await addNotice(db, {
            userId, key: `remind:${slot.toISOString()}`, title: "Posts are waiting for your approval",
            text: `${plural(total, "post is", "posts are")} waiting. Without your approval, nothing goes out on ${await show(userId, slot)}.`,
            path: "/posts",
          });
        }
        if (page.length < BATCH) return;
        after = page.at(-1)!.userId;
      }
    },

    /** Tells users about posts that didn't go out, with one message for everything that failed together. */
    async alertFailed(now = new Date()) {
      const failed = await db
        .selectDistinct({ userId: postTargets.userId })
        .from(postTargets)
        .where(and(eq(postTargets.status, "failed"), isNull(postTargets.alertedAt)))
        .limit(BATCH);
      for (const { userId } of failed) {
        await db.transaction(async (tx) => {
          const targets = await tx
            .update(postTargets)
            .set({ alertedAt: now })
            .where(and(eq(postTargets.userId, userId), eq(postTargets.status, "failed"), isNull(postTargets.alertedAt)))
            .returning();
          if (targets.length === 0) return;
          const lines = targets.map(
            ({ platform, accountName, error }) => `- ${findPlatform(platform)?.name ?? platform} (${accountName}): ${error ?? "It didn't work."}`,
          );
          await addNotice(tx, {
            userId, key: `failed:${targets.map(({ id }) => id).sort()[0]}:${now.toISOString()}`,
            title: "A post didn't go out",
            text: `This went wrong:\n${[...new Set(lines)].join("\n")}\n\nYou can try again on the Posts page, under Posted, or copy the text and post it yourself.`,
            path: "/posts?tab=posted",
          });
        });
      }
    },

    /** Some platforms make people connect again now and then. A week's warning keeps posts from stopping. */
    async alertExpiring(now = new Date()) {
      if (RENEWED_BY_HAND.length === 0) return;
      const soon = await db
        .select({ id: connections.id, userId: connections.userId, provider: connections.provider, label: connections.label, expiresAt: connections.expiresAt })
        .from(connections)
        .where(
          and(
            eq(connections.type, "platform"),
            inArray(connections.provider, RENEWED_BY_HAND),
            gt(connections.expiresAt, now),
            lte(connections.expiresAt, new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY_MS)),
          ),
        )
        .limit(BATCH);
      for (const { id, userId, provider, label, expiresAt } of soon) {
        const name = GATEWAYS.find((gateway) => gateway.id === provider)?.name ?? provider;
        // The key holds the end date, so connecting again starts a new warning for the next one.
        await addNotice(db, {
          userId, key: `expiring:${id}:${expiresAt!.toISOString()}`, title: `Connect ${name} again soon`,
          text: `${name} (${label}) stops working on ${await show(userId, expiresAt!)}. ${name} asks you to connect again every 60 days. Click Connect again in Settings, under Accounts, and your posts keep going out.`,
          path: "/settings/accounts",
        });
      }
    },

    /** A key that stopped working would otherwise only show once the drafts run out. */
    async alertUnwritten(now = new Date()) {
      const found = await db
        .select({ userId: plans.userId, total: count(), error: sql<string | null>`max(${posts.error})` })
        .from(plans)
        .innerJoin(posts, eq(posts.userId, plans.userId))
        .where(
          and(
            eq(posts.writing, "failed"), eq(posts.status, "draft"), eq(posts.autoPicked, true), isNotNull(posts.error),
            gte(posts.updatedAt, new Date(now.getTime() - HOUR_MS)),
            // Wait for the rest of the batch, so there's one message with the right number.
            sql`not exists (select 1 from posts busy where busy.user_id = ${plans.userId} and busy.writing = 'writing')`,
          ),
        )
        .groupBy(plans.userId)
        .limit(BATCH);
      for (const { userId, total, error } of found) {
        await addNotice(db, {
          userId, key: `unwritten:${now.toISOString().slice(0, 10)}`, title: "Some drafts couldn't be written",
          text: `${plural(total, "draft")} for your plan failed. ${error} We try again every day.`,
          path: "/settings/ai",
        });
      }
    },
  };
}

export type Planner = ReturnType<typeof createPlanner>;
