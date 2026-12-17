import { Queue, Worker } from "bullmq";
import { connectRedis } from "./redis.ts";
import type { DraftWriter } from "./draft-writer.ts";
import type { PostStore } from "./posts.ts";

const BATCH = 500;
const CHECK_MINUTES = 1;

/** Used by the API to start work straight away. */
export function createDraftQueue(redisUrl: string, name = "drafts") {
  const connection = connectRedis(redisUrl);
  const queue = new Queue(name, {
    connection,
    // Finished jobs are removed at once, so the same post can be queued again.
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
  });
  queue.on("error", (error) => console.error("Draft queue problem:", error.message));
  return {
    queue,
    async add(posts: { id: string; userId: string }[]) {
      if (posts.length === 0) return;
      // The ID stops a post from being queued twice.
      await queue.addBulk(posts.map(({ id, userId }) => ({ name: "write", data: { id, userId }, opts: { jobId: id } })));
    },
    async stop() {
      await queue.close();
      connection.disconnect();
    },
  };
}

/** Writes drafts. Also looks for ones whose job was lost, because the database is the real list. */
export async function startDraftJobs(options: {
  store: PostStore;
  write: DraftWriter;
  redisUrl: string;
  concurrency: number;
  queueName?: string;
}) {
  const drafts = createDraftQueue(options.redisUrl, options.queueName);
  const connection = connectRedis(options.redisUrl);
  const worker = new Worker(
    drafts.queue.name,
    async (job) => {
      if (job.name === "find-unwritten") return drafts.add(await options.store.listUnwritten(BATCH));
      await options.write(job.data.userId, job.data.id);
    },
    { connection, concurrency: options.concurrency },
  );
  worker.on("failed", (job, error) => console.error(`${job?.name} failed:`, error.message));
  worker.on("error", (error) => console.error("Worker error:", error.message));

  await drafts.queue.upsertJobScheduler(
    "find-unwritten", { every: CHECK_MINUTES * 60_000 }, { name: "find-unwritten" },
  );
  await worker.waitUntilReady();
  return {
    queue: drafts.queue,
    add: drafts.add,
    async stop() {
      await worker.close();
      await drafts.stop();
      connection.disconnect();
    },
  };
}
