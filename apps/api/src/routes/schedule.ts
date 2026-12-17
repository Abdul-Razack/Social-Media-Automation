import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { isTimeZone } from "../next-time.ts";
import type { AccountStore } from "../platform-accounts.ts";
import { toPublicPost } from "../posts.ts";
import type { PublishLimits } from "../publish-settings.ts";
import { isDryRun, type Publisher } from "../publisher.ts";
import type { Schedule } from "../schedule.ts";

const idParams = z.object({ id: z.uuid() });
const timeBody = z.object({ at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose a date and time.") });

/** The days and times a user posts. The plan form sends these too. */
export const timesBody = (maxTimes: number) =>
  z.object({
    weekdays: z
      .array(z.number().int().min(0).max(6))
      .min(1, "Choose at least one day.")
      .max(7)
      .transform((days) => [...new Set(days)].sort()),
    times: z
      .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time."))
      .min(1, "Add at least one time.")
      .max(maxTimes, `Use ${maxTimes} times a day at most.`)
      .transform((times) => [...new Set(times)].sort()),
    timeZone: z.string().refine(isTimeZone, "Choose a time zone from the list."),
  });

/** Registered behind the login check in app.ts. */
export function scheduleRoutes(
  app: FastifyInstance,
  options: {
    schedule: Schedule;
    publisher: Publisher;
    accounts: AccountStore;
    limits: PublishLimits;
    /** Lets the worker look now instead of at the next minute. */
    checkPublishing: () => Promise<void>;
    /** Moves the weekly review after the user's time zone changed. */
    moveReview: (userId: string) => Promise<void>;
  },
) {
  const { schedule, publisher, limits } = options;
  const settingsBody = timesBody(limits.maxTimes).extend({ paused: z.boolean() });
  const notFound = (reply: FastifyReply) => reply.status(404).send({ message: "That post no longer exists." });
  const readId = (request: FastifyRequest) => idParams.safeParse(request.params).data?.id;
  const wakeWorker = (request: FastifyRequest) =>
    options.checkPublishing().catch((error) => request.log.error({ err: error }, "Could not tell the worker about a post"));

  app.get("/api/schedule", async (request) => {
    const userId = request.user.id;
    const [settings, { upcoming, past }, connections] = await Promise.all([
      schedule.getSettings(userId), schedule.overview(userId), options.accounts.list(userId),
    ]);
    return {
      settings,
      maxTimes: limits.maxTimes,
      dryRun: limits.dryRun,
      accounts: connections.flatMap((connection) => connection.accounts).filter(({ active }) => active),
      upcoming: upcoming.map(toPublicPost),
      past: past.map(({ post, targets }) => ({
        post: toPublicPost(post),
        targets: targets.map((target) => ({
          id: target.id, platform: target.platform, accountName: target.accountName, status: target.status, url: target.url,
          error: target.error, publishedAt: target.publishedAt, nextTryAt: target.nextTryAt, wasTest: isDryRun(target),
        })),
      })),
    };
  });

  app.put("/api/schedule/settings", async (request) => {
    const settings = await schedule.saveSettings(request.user.id, settingsBody.parse(request.body));
    if (settings.timeZone !== request.user.timeZone) await options.moveReview(request.user.id);
    return { settings };
  });

  app.post("/api/posts/:id/publish-now", async (request, reply) => {
    const id = readId(request);
    if (!id || !(await schedule.setTime(request.user.id, id, "now"))) return notFound(reply);
    await wakeWorker(request);
    return reply.status(202).send({});
  });

  app.put("/api/posts/:id/time", async (request, reply) => {
    const id = readId(request);
    const { at } = timeBody.parse(request.body);
    return (id && (await schedule.setTime(request.user.id, id, at))) || notFound(reply);
  });

  app.post("/api/targets/:id/retry", async (request, reply) => {
    const id = readId(request);
    if ((await schedule.getSettings(request.user.id)).paused) {
      return reply.status(409).send({ message: "Posting is paused. Switch it on first." });
    }
    if (!id || !(await publisher.retry(request.user.id, id))) return notFound(reply);
    await wakeWorker(request);
    return reply.status(202).send({});
  });
}
