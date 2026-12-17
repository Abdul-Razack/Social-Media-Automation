import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Planner } from "../planner.ts";
import type { PlanLimits } from "../plans.ts";
import type { ReviewStore } from "../reviews.ts";
import type { Schedule } from "../schedule.ts";
import { timesBody } from "./schedule.ts";

const share = z.number("Choose a number.").int("Use whole numbers.").min(0, "Use 0 or more.").max(10, "Use 10 at most.");
const monthQuery = z.object({ month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Choose a month.") });

/** Registered behind the login check in app.ts. */
export function planRoutes(
  app: FastifyInstance,
  options: {
    planner: Planner;
    schedule: Schedule;
    reviews: ReviewStore;
    limits: PlanLimits;
    maxTimes: number;
    queueDrafts: (posts: { id: string; userId: string }[]) => Promise<void>;
    checkReviews: () => Promise<void>;
  },
) {
  const { planner, schedule, reviews, limits } = options;
  const daysMessage = `Choose 1 to ${limits.maxDays} days.`;
  const body = timesBody(options.maxTimes).extend({
    days: z.number(daysMessage).int(daysMessage).min(1, daysMessage).max(limits.maxDays, daysMessage).nullable(),
    mix: z.object({ github: share, internet: share }).refine(({ github, internet }) => github + internet > 0, "Choose at least one kind of source."),
    remind: z.boolean(),
  });

  async function read(userId: string) {
    const [plan, { weekdays, times, paused, timeZone }, review] = await Promise.all([
      planner.get(userId), schedule.getSettings(userId), reviews.getSettings(userId),
    ]);
    return {
      plan: plan && {
        startedAt: plan.startedAt, endsAt: plan.endsAt, mix: plan.mix, remind: plan.remind, problem: plan.problem,
        days: plan.endsAt && Math.round((plan.endsAt.getTime() - plan.startedAt.getTime()) / 86_400_000),
        sent: await planner.sentSince(userId, plan.startedAt),
      },
      settings: { weekdays, times, paused, timeZone },
      review: { enabled: review.enabled, nextAt: review.nextAt },
      limits: { days: limits.days, maxDays: limits.maxDays, maxWeekly: limits.maxWeekly, maxTimes: options.maxTimes },
    };
  }

  app.get("/api/plan", async (request) => read(request.user.id));

  app.get("/api/plan/calendar", async (request) => {
    const { month } = monthQuery.parse(request.query);
    return { entries: await planner.calendar(request.user.id, month) };
  });

  app.put(
    "/api/plan",
    {
      config: {
        rateLimit: {
          max: 10, timeWindow: "1 minute", hook: "preHandler" as const, keyGenerator: (request: FastifyRequest) => `plan:${request.user.id}`,
        },
      },
    },
    async (request) => {
      const work = await planner.save(request.user.id, body.parse(request.body));
      // If the queue is down, the worker still finds them within a minute.
      await Promise.all([options.queueDrafts(work), options.checkReviews()]).catch((error) =>
        request.log.error({ err: error }, "Could not tell the worker about a plan"),
      );
      return read(request.user.id);
    },
  );

  app.delete("/api/plan", async (request, reply) => {
    await planner.stop(request.user.id);
    return reply.status(204).send();
  });
}
