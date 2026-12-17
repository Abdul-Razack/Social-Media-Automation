import { and, asc, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, lte, notExists, schema, sql, type Db } from "@social/db";
import { fromLocal, upcomingTimes } from "./next-time.ts";
import { PostRequestError } from "./posts.ts";
import type { PublishLimits } from "./publish-settings.ts";

const { accounts, postingSettings, posts, postTargets, users } = schema;
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface PostingSettings {
  weekdays: number[];
  times: string[];
  paused: boolean;
  timeZone: string;
}

const HISTORY = 30;
const BATCH = 500;
const MAX_AHEAD_MS = 366 * 86_400_000;

/**
 * Decides when approved posts go out. A post keeps only its time until that
 * time comes. Then it gets one "target" for each account that's switched on,
 * so switching accounts on or off works for everything still to come.
 */
export function createSchedule({ db, limits }: { db: Db; limits: PublishLimits }) {
  const targetsOf = (tx: Pick<Db, "select">) =>
    tx.select({ id: postTargets.id }).from(postTargets).where(eq(postTargets.postId, posts.id));
  /** Approved, and nothing has been sent anywhere yet. */
  const isWaiting = (tx: Pick<Db, "select">) => and(eq(posts.status, "approved"), notExists(targetsOf(tx)));

  /** One change to a user's schedule at a time, so two posts never get the same time. */
  const lock = (tx: Transaction, userId: string) => tx.execute(sql`select 1 from users where id = ${userId} for update`);

  async function getSettings(userId: string, tx: Pick<Db, "select"> = db): Promise<PostingSettings> {
    const [row] = await tx
      .select({ settings: postingSettings, timeZone: users.timeZone })
      .from(users)
      .leftJoin(postingSettings, eq(postingSettings.userId, users.id))
      .where(eq(users.id, userId));
    return {
      weekdays: row?.settings?.weekdays ?? limits.weekdays,
      times: row?.settings?.times ?? limits.times,
      paused: row?.settings?.paused ?? false,
      timeZone: row?.timeZone ?? "UTC",
    };
  }

  const activeAccounts = (tx: Pick<Db, "select">, userId: string) =>
    tx.select().from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.active, true))).orderBy(asc(accounts.createdAt));

  /** When approved posts are already going out. */
  async function takenTimes(tx: Pick<Db, "select">, userId: string) {
    const rows = await tx
      .select({ at: posts.publishAt })
      .from(posts)
      .where(and(eq(posts.userId, userId), isWaiting(tx), isNotNull(posts.publishAt)));
    return new Set(rows.map(({ at }) => at!.getTime()));
  }

  /** Gives each approved post without a time the next free one. The caller may already hold the lock. */
  async function plan(tx: Transaction, userId: string, now = new Date()) {
    await lock(tx, userId);
    if ((await activeAccounts(tx, userId)).length === 0) return;
    const waiting = await tx
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.userId, userId), isWaiting(tx), isNull(posts.publishAt)))
      .orderBy(asc(posts.approvedAt), asc(posts.createdAt), asc(posts.id));
    if (waiting.length === 0) return;
    const taken = await takenTimes(tx, userId);
    const times = upcomingTimes(now, await getSettings(userId, tx));
    for (const { id } of waiting) {
      let at = times.next().value as Date;
      while (taken.has(at.getTime())) at = times.next().value as Date;
      await tx.update(posts).set({ publishAt: at, timeChosen: false }).where(eq(posts.id, id));
    }
  }

  /** Moves everything still to come to the user's current days and times. Times they picked by hand stay. */
  const replan = (userId: string, now = new Date()) =>
    db.transaction(async (tx) => {
      await lock(tx, userId);
      await tx
        .update(posts)
        .set({ publishAt: null })
        .where(and(eq(posts.userId, userId), isWaiting(tx), eq(posts.timeChosen, false)));
      await plan(tx, userId, now);
    });

  return {
    getSettings,
    lock,
    plan,
    replan,
    /** The user's times from now on that no approved post has taken. */
    async freeTimes(userId: string, { now = new Date(), until, max = 1000 }: { now?: Date; until: Date | null; max?: number }) {
      const taken = await takenTimes(db, userId);
      const free: Date[] = [];
      for (const at of upcomingTimes(now, await getSettings(userId))) {
        if (free.length >= max || (until && at >= until)) break;
        if (!taken.has(at.getTime())) free.push(at);
      }
      return free;
    },

    planNow: (userId: string, now = new Date()) => db.transaction((tx) => plan(tx, userId, now)),

    async saveSettings(userId: string, { timeZone, ...values }: PostingSettings, now = new Date()) {
      await db.transaction(async (tx) => {
        await tx.update(users).set({ timeZone }).where(eq(users.id, userId));
        await tx
          .insert(postingSettings)
          .values({ userId, ...values })
          .onConflictDoUpdate({ target: postingSettings.userId, set: { ...values, updatedAt: new Date() } });
      });
      await replan(userId, now);
      return getSettings(userId);
    },

    /** A post can't be deleted halfway through going out. */
    async checkIdle(tx: Transaction, userId: string, postId: string) {
      const [busy] = await tx
        .select({ id: postTargets.id })
        .from(postTargets)
        .where(and(eq(postTargets.postId, postId), eq(postTargets.userId, userId), inArray(postTargets.status, ["scheduled", "publishing"])))
        .limit(1);
      if (busy) throw new PostRequestError("This post is going out right now. Wait a minute, then look again.");
    },

    /** Takes a post off the schedule. Refuses once it's out, because that can't be undone from here. */
    async release(tx: Transaction, postId: string) {
      const targets = await tx.select({ status: postTargets.status }).from(postTargets).where(eq(postTargets.postId, postId));
      if (targets.some(({ status }) => status === "scheduled" || status === "publishing")) {
        throw new PostRequestError("This post is going out right now. Wait a minute, then look again.");
      }
      if (targets.some(({ status }) => status === "published")) {
        throw new PostRequestError("This post is already out. You can only remove it on the platform itself.");
      }
      await tx.delete(postTargets).where(eq(postTargets.postId, postId));
      await tx.update(posts).set({ publishAt: null, timeChosen: false }).where(eq(posts.id, postId));
    },

    /** Posts now, or at a local time such as 2026-12-20T09:00. Null if the post isn't theirs. */
    async setTime(userId: string, postId: string, when: "now" | (string & {}), now = new Date()) {
      return db.transaction(async (tx) => {
        await lock(tx, userId);
        const [post] = await tx.select({ id: posts.id }).from(posts).where(and(eq(posts.id, postId), eq(posts.userId, userId)));
        if (!post) return null;
        const settings = await getSettings(userId, tx);
        if ((await activeAccounts(tx, userId)).length === 0) {
          throw new PostRequestError("There's no account to post to. Connect one, or switch one on.");
        }
        if (when === "now" && settings.paused) throw new PostRequestError("Posting is paused. Switch it on first.");
        const at = when === "now" ? now : fromLocal(when, settings.timeZone);
        if (!at) throw new PostRequestError("Choose a date and time.");
        if (at < now) throw new PostRequestError("That time has passed. Choose a later one.");
        if (at.getTime() - now.getTime() > MAX_AHEAD_MS) throw new PostRequestError("Choose a time within the next year.");
        const [changed] = await tx
          .update(posts)
          .set({ publishAt: at, timeChosen: true })
          .where(and(eq(posts.id, postId), isWaiting(tx)))
          .returning({ publishAt: posts.publishAt });
        if (!changed) throw new PostRequestError("This post isn't waiting to go out.");
        return changed;
      });
    },

    /** Posts still to come, and what happened to the latest ones. */
    async overview(userId: string) {
      const mine = eq(posts.userId, userId);
      const upcoming = await db
        .select()
        .from(posts)
        .where(and(mine, isWaiting(db)))
        .orderBy(sql`${posts.publishAt} asc nulls last`, asc(posts.approvedAt))
        .limit(100);
      const past = await db
        .select()
        .from(posts)
        .where(and(mine, exists(targetsOf(db))))
        .orderBy(desc(posts.publishAt), asc(posts.id))
        .limit(HISTORY);
      const targets = past.length
        ? await db
            .select()
            .from(postTargets)
            .where(and(eq(postTargets.userId, userId), inArray(postTargets.postId, past.map(({ id }) => id))))
            .orderBy(asc(postTargets.createdAt), asc(postTargets.platform))
        : [];
      return { upcoming, past: past.map((post) => ({ post, targets: targets.filter(({ postId }) => postId === post.id) })) };
    },

    /** Approved posts in a period, with what happened to the ones that went out. */
    async between(userId: string, from: Date, to: Date) {
      const found = await db
        .select()
        .from(posts)
        .where(and(eq(posts.userId, userId), eq(posts.status, "approved"), gte(posts.publishAt, from), lt(posts.publishAt, to)))
        .orderBy(asc(posts.publishAt));
      const targets = found.length
        ? await db
            .select({ postId: postTargets.postId, status: postTargets.status })
            .from(postTargets)
            .where(and(eq(postTargets.userId, userId), inArray(postTargets.postId, found.map(({ id }) => id))))
        : [];
      return found.map((post) => ({ post, statuses: targets.filter(({ postId }) => postId === post.id).map(({ status }) => status) }));
    },

    // --- For the worker. These cover every user. ---

    /** Finds approved posts without a time, for example after something was interrupted. */
    async planAll(now = new Date()) {
      const found = await db
        .selectDistinct({ userId: posts.userId })
        .from(posts)
        .where(
          and(
            isWaiting(db),
            isNull(posts.publishAt),
            exists(db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.userId, posts.userId), eq(accounts.active, true)))),
          ),
        )
        .limit(BATCH);
      for (const { userId } of found) await db.transaction((tx) => plan(tx, userId, now));
    },

    /** Posts whose time has come get one target for each account. */
    async openDue(now = new Date()) {
      const due = await db
        .select({ id: posts.id, userId: posts.userId })
        .from(posts)
        .leftJoin(postingSettings, eq(postingSettings.userId, posts.userId))
        .where(and(isWaiting(db), lte(posts.publishAt, now), sql`${postingSettings.paused} is not true`))
        .orderBy(asc(posts.publishAt))
        .limit(BATCH);
      for (const { id, userId } of due) {
        await db.transaction(async (tx) => {
          await lock(tx, userId);
          // The user may have changed their mind while we waited for the lock.
          const [post] = await tx.select().from(posts).where(and(eq(posts.id, id), isWaiting(tx), lte(posts.publishAt, now)));
          if (!post) return;
          const active = await activeAccounts(tx, userId);
          const lateHours = (now.getTime() - post.publishAt!.getTime()) / 3_600_000;
          if (active.length === 0 || lateHours > limits.lateHours) {
            await tx.update(posts).set({ publishAt: null, timeChosen: false }).where(eq(posts.id, id));
            return plan(tx, userId, now);
          }
          await tx.insert(postTargets).values(
            active.map((account) => ({
              userId, postId: id, accountId: account.id, platform: account.platform, accountExternalId: account.externalId,
              accountName: account.name, dueAt: post.publishAt!, nextTryAt: now,
            })),
          );
        });
      }
    },
  };
}

export type Schedule = ReturnType<typeof createSchedule>;
