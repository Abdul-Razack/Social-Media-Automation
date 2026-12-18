import { Queue, Worker } from "bullmq";
import type { NoticeSender } from "./notices.ts";
import type { Planner } from "./planner.ts";
import { connectRedis } from "./redis.ts";

const CHECK_MINUTES = 1;

/** Every minute: fills plans, ends finished ones, and sends reminders and alerts. The database is the real list. */
export async function startPlanJobs(options: {
  planner: Planner;
  notices: NoticeSender;
  queueDrafts: (posts: { id: string; userId: string }[]) => Promise<void>;
  redisUrl: string;
  name?: string;
}) {
  const { planner, notices } = options;
  const connection = connectRedis(options.redisUrl);
  const queue = new Queue(options.name ?? "plans", { connection, defaultJobOptions: { removeOnComplete: true, removeOnFail: 100 } });
  queue.on("error", (error) => console.error("Plan queue problem:", error.message));

  const steps = {
    end: () => planner.endDue(),
    fill: async () => options.queueDrafts(await planner.fillDue()),
    remind: () => planner.remindDue(),
    failed: () => planner.alertFailed(),
    unwritten: () => planner.alertUnwritten(),
    expiring: () => planner.alertExpiring(),
    send: () => notices.sendDue(),
  };
  const worker = new Worker(
    queue.name,
    async () => {
      // A problem with one must not hold back the others, above all not the alerts.
      for (const [name, step] of Object.entries(steps)) {
        await step().catch((error) => console.error(`Plan step "${name}" failed:`, (error as Error).message));
      }
    },
    { connection },
  );
  worker.on("error", (error) => console.error("Worker error:", error.message));

  await queue.upsertJobScheduler("check", { every: CHECK_MINUTES * 60_000 }, { name: "check" });
  await worker.waitUntilReady();
  return {
    async stop() {
      await worker.close();
      await queue.close();
      connection.disconnect();
    },
  };
}
