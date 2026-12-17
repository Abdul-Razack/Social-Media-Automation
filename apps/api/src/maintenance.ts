import type { Db } from "@social/db";
import { Queue, Worker } from "bullmq";
import { cleanUpExpired } from "./cleanup.ts";
import { connectRedis } from "./redis.ts";

/** Starts the queue for housekeeping jobs. Cleanup runs every night at 03:00 UTC. */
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
  const worker = new Worker(name, async () => ({ ...(await cleanUpExpired(options.db)), media: (await options.pruneMedia?.()) ?? 0 }), { connection });
  worker.on("completed", (job, result) => console.log(`${job.name} finished:`, result));
  worker.on("failed", (job, error) => console.error(`${job?.name} failed:`, error.message));
  worker.on("error", (error) => console.error("Worker error:", error.message));

  await queue.upsertJobScheduler(
    "clean-up-expired",
    { pattern: "0 3 * * *", tz: "UTC" },
    { name: "clean-up-expired" },
  );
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
