import { Queue, Worker } from "bullmq";
import type { Publisher } from "./publisher.ts";
import { connectRedis } from "./redis.ts";
import type { Schedule } from "./schedule.ts";

const BATCH = 500;
const CHECK_MINUTES = 1;

export function createPublishQueue(redisUrl: string, name = "publishing") {
  const connection = connectRedis(redisUrl);
  const queue = new Queue(name, { connection, defaultJobOptions: { removeOnComplete: true, removeOnFail: 100 } });
  queue.on("error", (error) => console.error("Publishing queue problem:", error.message));
  return {
    queue,
    /** Looks now instead of at the next minute, for example after "Post now". */
    checkNow: async () => void (await queue.add("check", {})),
    async stop() {
      await queue.close();
      connection.disconnect();
    },
  };
}

export type PublishQueue = ReturnType<typeof createPublishQueue>;

/** Every minute: plans approved posts, opens the ones that are due, and sends them. The database is the real list. */
export async function startPublishJobs(options: {
  schedule: Schedule;
  publisher: Publisher;
  redisUrl: string;
  concurrency: number;
  queue: PublishQueue;
}) {
  const { schedule, publisher } = options;
  const { queue } = options.queue;
  const connection = connectRedis(options.redisUrl);

  async function check() {
    await schedule.planAll();
    await schedule.openDue();
    const due = await publisher.listDue(BATCH);
    // The ID stops a target from being queued twice.
    await queue.addBulk(due.map(({ id }) => ({ name: "publish", data: { id }, opts: { jobId: id } })));
  }

  const worker = new Worker(
    queue.name,
    async (job) => {
      if (job.name === "check") return check();
      const next = await publisher.run(job.data.id);
      if (!next) return;
      // If this job gets lost, the next check finds the target anyway.
      await queue.add("publish", { id: job.data.id }, {
        jobId: `${job.data.id}-${next.getTime()}`, delay: Math.max(0, next.getTime() - Date.now()),
      });
    },
    { connection, concurrency: options.concurrency },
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
