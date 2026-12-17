import { and, asc, count, desc, eq, inArray, isNotNull, lte, ne, schema, type Db } from "@social/db";
import type { Env } from "./env.ts";
import { nextWeekly } from "./next-time.ts";
import type { PlanStore } from "./plans.ts";
import { PostRequestError, type PostStore } from "./posts.ts";

const { connections, posts, reviews, reviewSettings, users } = schema;

export interface ReviewLimits {
  weekday: number;
  time: string;
  posts: number;
  maxPosts: number;
  waitMinutes: number;
}

export const reviewLimits = (env: Env): ReviewLimits => ({
  weekday: env.REVIEW_WEEKDAY,
  time: env.REVIEW_TIME,
  posts: env.REVIEW_POSTS,
  maxPosts: env.REVIEW_POSTS_MAX,
  waitMinutes: env.REVIEW_WAIT_MINUTES,
});

export async function hasAiKey(db: Db, userId: string) {
  const [key] = await db
    .select({ id: connections.id })
    .from(connections)
    .where(and(eq(connections.userId, userId), eq(connections.type, "ai")))
    .limit(1);
  return key !== undefined;
}

export interface ReviewSettings {
  enabled: boolean;
  weekday: number;
  time: string;
  posts: number;
  email: boolean;
  timeZone: string;
}

export const NO_KEY = "Add an AI key, so new posts can be written.";
export const TOO_FEW_ITEMS = "There weren't enough new items. Add more sources to get more posts.";

/** Every function a user can reach needs their ID, so no query can run without an owner. */
export function createReviewStore(options: { db: Db; posts: PostStore; limits: ReviewLimits; plans: PlanStore }) {
  const { db, limits, plans } = options;

  async function getSettings(userId: string) {
    const [user] = await db.select({ timeZone: users.timeZone }).from(users).where(eq(users.id, userId));
    const [row] = await db.select().from(reviewSettings).where(eq(reviewSettings.userId, userId));
    return {
      enabled: row?.enabled ?? false,
      weekday: row?.weekday ?? limits.weekday,
      time: row?.time ?? limits.time,
      posts: Math.min(row?.posts ?? limits.posts, limits.maxPosts),
      email: row?.email ?? true,
      timeZone: user?.timeZone ?? "UTC",
      nextAt: row?.enabled ? row.nextAt : null,
    };
  }

  /**
   * Gathers the posts for one review: ones still waiting from last time, then
   * finished drafts, then new drafts for the rest. The worker writes those.
   */
  async function start(userId: string, now = new Date()) {
    const settings = await getSettings(userId);
    const plan = await plans.get(userId);
    const target = plan ? await plans.wanted(userId, plan, settings.nextAt, now) : settings.posts;
    const [review] = await db.insert(reviews).values({ userId }).onConflictDoNothing().returning();
    if (!review) throw new PostRequestError("Your posts are already being prepared.");

    const waiting = await db
      .update(posts)
      .set({ reviewId: review.id })
      .where(and(eq(posts.userId, userId), eq(posts.status, "awaiting_approval")))
      .returning({ id: posts.id });
    const drafts = await db
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.userId, userId), eq(posts.status, "draft"), ne(posts.writing, "failed")))
      .orderBy(asc(posts.createdAt))
      .limit(Math.max(0, target - waiting.length));
    if (drafts.length > 0) {
      await db
        .update(posts)
        .set({ reviewId: review.id })
        .where(and(eq(posts.userId, userId), inArray(posts.id, drafts.map(({ id }) => id))));
    }

    const missing = target - waiting.length - drafts.length;
    let written: { id: string }[] = [];
    if (missing > 0) {
      let problem: string | null = null;
      if (!(await hasAiKey(db, userId))) problem = NO_KEY;
      else {
        try {
          written = await options.posts.start(userId, { count: missing, reviewId: review.id, mix: plan?.mix });
          if (written.length < missing) problem = TOO_FEW_ITEMS;
        } catch (error) {
          if (!(error instanceof PostRequestError)) throw error;
          problem = error.message;
        }
      }
      if (problem) await db.update(reviews).set({ problem }).where(eq(reviews.id, review.id));
    }
    return { id: review.id, toWrite: written.map(({ id }) => ({ id, userId })) };
  }

  return {
    getSettings,
    start,

    async saveSettings(userId: string, { timeZone, ...settings }: ReviewSettings, now = new Date()) {
      const nextAt = settings.enabled ? nextWeekly(now, { ...settings, timeZone }) : null;
      await db.transaction(async (tx) => {
        await tx.update(users).set({ timeZone }).where(eq(users.id, userId));
        const values = { ...settings, nextAt };
        await tx
          .insert(reviewSettings)
          .values({ userId, ...values })
          .onConflictDoUpdate({ target: reviewSettings.userId, set: { ...values, updatedAt: new Date() } });
      });
      return getSettings(userId);
    },

    async latest(userId: string) {
      const [row] = await db
        .select({ id: reviews.id, status: reviews.status, problem: reviews.problem, createdAt: reviews.createdAt })
        .from(reviews)
        .where(eq(reviews.userId, userId))
        .orderBy(desc(reviews.createdAt))
        .limit(1);
      return row ?? null;
    },

    // --- For the worker. These cover every user. ---

    /** Starts each review whose time has come, and plans the next one. */
    async startDue(now = new Date()) {
      const due = await db
        .select({ settings: reviewSettings, timeZone: users.timeZone })
        .from(reviewSettings)
        .innerJoin(users, eq(users.id, reviewSettings.userId))
        .where(and(eq(reviewSettings.enabled, true), isNotNull(reviewSettings.nextAt), lte(reviewSettings.nextAt, now)))
        .orderBy(asc(reviewSettings.nextAt))
        .limit(500);
      const toWrite: { id: string; userId: string }[] = [];
      for (const { settings, timeZone } of due) {
        // Only one worker gets past this, so a review is never started twice.
        const [claimed] = await db
          .update(reviewSettings)
          .set({ nextAt: nextWeekly(now, { ...settings, timeZone }) })
          .where(and(eq(reviewSettings.userId, settings.userId), eq(reviewSettings.nextAt, settings.nextAt!)))
          .returning({ userId: reviewSettings.userId });
        if (!claimed) continue;
        try {
          toWrite.push(...(await start(settings.userId, now)).toWrite);
        } catch (error) {
          // One user's problem must not stop the others. A review that's already running is fine.
          if (!(error instanceof PostRequestError)) console.error("Could not start a review:", (error as Error).message);
        }
      }
      return toWrite;
    },

    /** Closes reviews whose drafts are written, or have taken too long. Returns the ones to announce. */
    async finishReady(now = new Date()) {
      const preparing = await db.select().from(reviews).where(eq(reviews.status, "preparing")).limit(500);
      const finished: { id: string; userId: string }[] = [];
      for (const review of preparing) {
        const [busy] = await db
          .select({ total: count() })
          .from(posts)
          .where(and(eq(posts.reviewId, review.id), eq(posts.writing, "writing")));
        const waitedMinutes = (now.getTime() - review.createdAt.getTime()) / 60_000;
        if (busy!.total > 0 && waitedMinutes < limits.waitMinutes) continue;
        const done = await db.transaction(async (tx) => {
          const [closed] = await tx
            .update(reviews)
            .set({ status: "ready", readyAt: now })
            .where(and(eq(reviews.id, review.id), eq(reviews.status, "preparing")))
            .returning();
          if (!closed) return false;
          const mine = and(eq(posts.reviewId, review.id), eq(posts.userId, review.userId));
          const ready = await tx
            .update(posts)
            .set({ status: "awaiting_approval" })
            .where(and(mine, eq(posts.writing, "ready"), inArray(posts.status, ["draft", "awaiting_approval"])))
            .returning({ id: posts.id });
          // Failed and slow ones stay on the Drafts page, where they can be tried again.
          const left = await tx
            .update(posts)
            .set({ reviewId: null })
            .where(and(mine, ne(posts.writing, "ready"), eq(posts.status, "draft")))
            .returning({ error: posts.error });
          if (left.length > 0 && !closed.problem) {
            const reason = left.find(({ error }) => error)?.error;
            const problem = `${left.length} ${left.length === 1 ? "draft isn't" : "drafts aren't"} finished.${reason ? ` ${reason}` : ""}`;
            await tx.update(reviews).set({ problem }).where(eq(reviews.id, review.id));
          } else if (ready.length === 0 && !closed.problem) {
            await tx.update(reviews).set({ problem: "There was nothing to prepare." }).where(eq(reviews.id, review.id));
          }
          return true;
        });
        if (done) finished.push({ id: review.id, userId: review.userId });
      }
      return finished;
    },

    /** What a message about a review needs. */
    async describe(userId: string, reviewId: string) {
      const [row] = await db
        .select({ problem: reviews.problem, readyAt: reviews.readyAt, email: users.email, name: users.name })
        .from(reviews)
        .innerJoin(users, eq(users.id, reviews.userId))
        .where(and(eq(reviews.id, reviewId), eq(reviews.userId, userId)));
      if (!row) return null;
      const waiting = await options.posts.listWaiting(userId);
      const { email: wantsEmail } = await getSettings(userId);
      return { ...row, wantsEmail, waiting };
    },
  };
}

export type ReviewStore = ReturnType<typeof createReviewStore>;
