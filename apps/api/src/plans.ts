import { eq, schema, type Db } from "@social/db";
import type { Env } from "./env.ts";
import type { Schedule } from "./schedule.ts";

const { plans } = schema;
const WEEK_MS = 7 * 86_400_000;

export type Plan = typeof plans.$inferSelect;

export interface PlanLimits {
  days: number;
  maxDays: number;
  /** The most posts a week, because a review can't hold more. */
  maxWeekly: number;
  draftsAhead: number;
  fillHours: number;
  remindHours: number;
}

export const planLimits = (env: Env): PlanLimits => ({
  days: env.PLAN_DAYS,
  maxDays: env.PLAN_DAYS_MAX,
  maxWeekly: env.REVIEW_POSTS_MAX,
  draftsAhead: env.PLAN_DRAFTS_AHEAD,
  fillHours: env.PLAN_FILL_HOURS,
  remindHours: env.PLAN_REMIND_HOURS,
});

/** Reading a plan. The weekly review needs this too, so it's separate from the planner. */
export function createPlanStore({ db, schedule, limits }: { db: Db; schedule: Pick<Schedule, "freeTimes">; limits: PlanLimits }) {
  const earliest = (a: Date | null, b: Date | null) => (a && b ? (a < b ? a : b) : (a ?? b));
  return {
    async get(userId: string): Promise<Plan | null> {
      return (await db.select().from(plans).where(eq(plans.userId, userId)))[0] ?? null;
    },

    /** How many posts one review needs: enough for every free time until the next review. */
    async wanted(userId: string, plan: Plan, nextReview: Date | null, now = new Date()) {
      const until = nextReview ?? new Date(now.getTime() + WEEK_MS);
      const count = async (end: Date) =>
        (await schedule.freeTimes(userId, { now, until: earliest(end, plan.endsAt), max: limits.maxWeekly })).length;
      // Right before a review, or when this week is full, it's about the week after.
      return (await count(until)) || count(new Date(until.getTime() + WEEK_MS));
    },
  };
}

export type PlanStore = ReturnType<typeof createPlanStore>;
