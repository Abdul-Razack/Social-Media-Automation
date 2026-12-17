import { Queue, Worker } from "bullmq";
import { connectRedis } from "./redis.ts";
import type { SourceStore } from "./sources.ts";

const BATCH = 500;

/** Looks for sources that are due every few minutes, and reads each one in its own job. */
export async function startSourceJobs(options: {
  store: SourceStore;
  redisUrl: string;
  checkMinutes: number;
  concurrency: number;
  queueName?: string;
}) {
  const name = options.queueName ?? "sources";
  const connection = connectRedis(options.redisUrl);
  const queue = new Queue(name, {
    connection,
    // Finished jobs are removed at once, so the same source can be queued again.
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
  });

  async function queueDue() {
    const due = await options.store.listDue(BATCH);
    // The ID stops a source from being queued twice while it waits.
    await queue.addBulk(due.map((source) => ({ name: "refresh", data: source, opts: { jobId: source.id } })));
  }

  const worker = new Worker(
    name,
    async (job) => {
      if (job.name === "find-due") return queueDue();
      const source = await options.store.refresh(job.data.userId, job.data.id);
      if (source?.problem) console.warn(`Source ${source.id} could not be read: ${source.problem}`);
    },
    { connection, concurrency: options.concurrency },
  );
  worker.on("failed", (job, error) => console.error(`${job?.name} failed:`, error.message));
  worker.on("error", (error) => console.error("Worker error:", error.message));

  await queue.upsertJobScheduler("find-due", { every: options.checkMinutes * 60_000 }, { name: "find-due" });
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
