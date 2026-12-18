import { Queue, Worker } from "bullmq";
import type { Mailer } from "./mailer.ts";
import { connectRedis } from "./redis.ts";
import type { ReviewStore } from "./reviews.ts";
import type { TelegramBot } from "./telegram-bot.ts";

const CHECK_MINUTES = 1;

export interface Announcer {
  email(userId: string, reviewId: string): Promise<void>;
  telegram(userId: string, reviewId: string): Promise<void>;
}

const plural = (total: number) => (total === 1 ? "1 post is" : `${total} posts are`);

/** Tells a user that posts are ready, or why none are. */
export function createAnnouncer(options: {
  reviews: ReviewStore;
  mailer: Mailer;
  bot: TelegramBot | null;
  appUrl: string;
}): Announcer {
  const load = async (userId: string, reviewId: string) => {
    const review = await options.reviews.describe(userId, reviewId);
    if (!review) return null;
    const headline =
      review.waiting.length > 0
        ? `${plural(review.waiting.length)} waiting for your approval.`
        : "No posts could be prepared this time.";
    return { ...review, text: [headline, review.problem].filter(Boolean).join("\n\n") };
  };
  return {
    async email(userId, reviewId) {
      const review = await load(userId, reviewId);
      if (!review?.wantsEmail) return;
      await options.mailer.send({
        to: review.email,
        subject: review.waiting.length > 0 ? "Your posts are ready to approve" : "We couldn't prepare your posts",
        text: `Hi ${review.name},\n\n${review.text}\n\nOpen your review: ${options.appUrl}/posts\n\nYou can turn off these emails with your weekly review: ${options.appUrl}/calendar#review`,
      });
    },
    async telegram(userId, reviewId) {
      const review = await load(userId, reviewId);
      if (review) await options.bot?.sendWaiting(userId, { intro: review.text, since: review.readyAt ?? new Date(0) });
    },
  };
}

/** Starts weekly reviews on time, and announces them once their drafts are written. */
export async function startReviewJobs(options: {
  reviews: ReviewStore;
  announcer: Announcer;
  bot: TelegramBot | null;
  queueDrafts: (posts: { id: string; userId: string }[]) => Promise<void>;
  redisUrl: string;
  queue: ReviewQueue;
}) {
  const { queue } = options.queue;
  const connection = connectRedis(options.redisUrl);

  async function check() {
    await options.queueDrafts(await options.reviews.startDue());
    for (const { id, userId } of await options.reviews.finishReady()) {
      // Separate jobs, so a problem with one doesn't repeat the other.
      for (const name of ["email", "telegram"]) {
        await queue.add(name, { userId, reviewId: id }, { attempts: 4, backoff: { type: "exponential", delay: 30_000 } });
      }
    }
    await options.bot?.sendRewritten();
  }

  const worker = new Worker(
    queue.name,
    async (job) => {
      const { userId, reviewId } = job.data;
      if (job.name === "check") await check();
      else if (job.name === "email") await options.announcer.email(userId, reviewId);
      else if (job.name === "telegram") await options.announcer.telegram(userId, reviewId);
      else if (job.name === "waiting") {
        await options.bot?.sendWaiting(userId, { intro: "These are waiting for you:", since: new Date(job.timestamp) });
      }
    },
    { connection, concurrency: 5 },
  );
  worker.on("failed", (job, error) => console.error(`${job?.name} failed:`, error.message));
  worker.on("error", (error) => console.error("Worker error:", error.message));

  await queue.upsertJobScheduler("check", { every: CHECK_MINUTES * 60_000 }, { name: "check" });
  await worker.waitUntilReady();
  return {
    async stop() {
      await worker.close();
      connection.disconnect();
    },
  };
}

export function createReviewQueue(redisUrl: string, name = "reviews") {
  const connection = connectRedis(redisUrl);
  const queue = new Queue(name, { connection, defaultJobOptions: { removeOnComplete: true, removeOnFail: 100 } });
  queue.on("error", (error) => console.error("Review queue problem:", error.message));
  return {
    queue,
    /** Looks now instead of at the next minute, for example when a draft was just written. */
    checkNow: async () => void (await queue.add("check", {})),
    sendWaiting: async (userId: string) => void (await queue.add("waiting", { userId })),
    async stop() {
      await queue.close();
      connection.disconnect();
    },
  };
}

export type ReviewQueue = ReturnType<typeof createReviewQueue>;
