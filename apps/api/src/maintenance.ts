import type { Db } from "@social/db";
import { Queue, Worker } from "bullmq";
import { cleanUpExpired } from "./cleanup.ts";
import { connectRedis } from "./redis.ts";

/**
 * Starts the queue for housekeeping jobs. Expired logins are cleaned up every night at
 * 03:00 UTC; cards, videos and screenshots no unpublished post needs, every hour.
 */
export async function startMaintenance(options: {
  db: Db;
  redisUrl: string;
  pruneMedia?: () => Promise<number>;
  queueName?: string;
}) {
  const name = options.queueName ?? "maintenance";
  const connection = connectRedis(options.redisUrl);

  const queue = new Queue(name, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: 30,
      removeOnFail: 100,
    },
  });
  const worker = new Worker(
    name,
    async (job) => (job.name === "prune-media" ? { media: (await options.pruneMedia?.()) ?? 0 } : cleanUpExpired(options.db)),
    { connection },
  );
  worker.on("completed", (job, result) => console.log(`${job.name} finished:`, result));
  worker.on("failed", (job, error) => console.error(`${job?.name} failed:`, error.message));
  worker.on("error", (error) => console.error("Worker error:", error.message));

  await queue.upsertJobScheduler(
    "clean-up-expired",
    { pattern: "0 3 * * *", tz: "UTC" },
    { name: "clean-up-expired" },
  );
  await queue.upsertJobScheduler("prune-media", { pattern: "20 * * * *", tz: "UTC" }, { name: "prune-media" });
  await worker.waitUntilReady();

  return {
    queue,
    worker,
    async stop() {
      await worker.close();
      await queue.close();
      connection.disconnect();
    },
  };
}
