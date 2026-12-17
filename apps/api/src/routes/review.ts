import type { Telegram } from "@social/telegram";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { isTimeZone } from "../next-time.ts";
import type { PostStore } from "../posts.ts";
import type { ReviewLimits, ReviewStore } from "../reviews.ts";
import type { TelegramLinks } from "../telegram-links.ts";

const perUserLimit = (max: number) => ({
  config: {
    rateLimit: {
      max,
      timeWindow: "1 minute",
      // Runs after the login check, when the user is known.
      hook: "preHandler" as const,
      keyGenerator: (request: FastifyRequest) => `${request.routeOptions.url}:${request.user.id}`,
    },
  },
});

/** Registered behind the login check in app.ts. */
export function reviewRoutes(
  app: FastifyInstance,
  options: {
    reviews: ReviewStore;
    posts: PostStore;
    limits: ReviewLimits;
    links: TelegramLinks;
    /** Null when no bot is set up. */
    telegram: Pick<Telegram, "getMe"> | null;
    /** A running plan decides how many posts a review needs. */
    hasPlan: (userId: string) => Promise<boolean>;
    queueDrafts: (posts: { id: string; userId: string }[]) => Promise<void>;
    /** Lets the worker close a review at once when there's nothing left to write. */
    checkReviews: () => Promise<void>;
    /** Moves planned posts after the user's time zone changed. */
    replan: (userId: string) => Promise<void>;
  },
) {
  const { reviews, posts, limits, links, telegram } = options;
  const countMessage = `Choose 1 to ${limits.maxPosts} posts.`;
  const settingsBody = z.object({
    enabled: z.boolean(),
    weekday: z.number("Choose a day.").int().min(0).max(6),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time."),
    posts: z.number(countMessage).int(countMessage).min(1, countMessage).max(limits.maxPosts, countMessage),
    email: z.boolean(),
    timeZone: z.string().refine(isTimeZone, "Choose a time zone from the list."),
  });
  const decideBody = z.object({
    decision: z.enum(["approved", "skipped", "reopen"]),
    posts: z.array(z.object({ id: z.uuid(), version: z.number().int() })).min(1).max(100),
  });

  app.get("/api/review", async (request) => {
    const userId = request.user.id;
    const [settings, latest, chat, hasPlan] = await Promise.all([
      reviews.getSettings(userId), reviews.latest(userId), links.chatOf(userId), options.hasPlan(userId),
    ]);
    return {
      settings, latest, hasPlan, maxPosts: limits.maxPosts,
      telegram: { available: telegram !== null, linkedTo: chat?.name ?? null },
    };
  });

  app.put("/api/review/settings", async (request) => {
    const settings = await reviews.saveSettings(request.user.id, settingsBody.parse(request.body));
    if (settings.timeZone !== request.user.timeZone) await options.replan(request.user.id);
    return { settings };
  });

  app.post("/api/review/start", perUserLimit(5), async (request, reply) => {
    const { toWrite } = await reviews.start(request.user.id);
    // If the queue is down, the worker still finds them within a minute.
    await Promise.all([options.queueDrafts(toWrite), options.checkReviews()]).catch((error) =>
      request.log.error({ err: error }, "Could not tell the worker about a review"),
    );
    return reply.status(201).send({ latest: await reviews.latest(request.user.id) });
  });

  app.post("/api/posts/decide", async (request) => {
    const { decision, posts: seen } = decideBody.parse(request.body);
    const { done, changed } = await posts.decide(request.user.id, decision, seen);
    return { posts: done, changed };
  });

  let botName: string | null = null;
  app.post("/api/telegram/link", perUserLimit(10), async (request, reply) => {
    if (!telegram) return reply.status(409).send({ message: "Telegram isn't set up on this server." });
    try {
      botName ??= (await telegram.getMe()).username;
    } catch (error) {
      request.log.error({ err: error }, "Could not reach Telegram");
      return reply.status(502).send({ message: "Telegram isn't answering right now. Try again in a few minutes." });
    }
    const { code, expiresAt } = await links.createCode(request.user.id);
    return { url: `https://t.me/${botName}?start=${code}`, expiresAt };
  });

  app.delete("/api/telegram/link", async (request, reply) => {
    await links.unlink(request.user.id);
    return reply.status(204).send();
  });
}
