import type { Db } from "@social/db";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { cleanUpExpired } from "./cleanup.ts";

/** Starts the queue for housekeeping jobs. Cleanup runs every night at 03:00 UTC. */
export async function startMaintenance(options: { db: Db; redisUrl: string; queueName?: string }) {
  const name = options.queueName ?? "maintenance";
  // BullMQ needs this setting so workers keep waiting for jobs if Redis restarts.
  const connection = new Redis(options.redisUrl, { maxRetriesPerRequest: null });
  connection.on("error", (error) => console.error("Redis connection problem:", error.message));

  const queue = new Queue(name, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 60_000 },
      removeOnComplete: 30,
      removeOnFail: 100,
    },
  });
  const worker = new Worker(name, () => cleanUpExpired(options.db), { connection });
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
