import { randomUUID } from "node:crypto";
import { QueueEvents } from "bullmq";
import { Redis } from "ioredis";
import { expect, it } from "vitest";
import { startMaintenance } from "../src/maintenance.ts";
import { startTestApp } from "./helpers.ts";

const redisUrl = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6380";

it("plans the nightly and hourly cleanups and runs them through the real queue", async () => {
  const t = await startTestApp();
  // A name of its own, so a worker running on this machine can't take the job.
  const queueName = `test-${randomUUID()}`;
  const maintenance = await startMaintenance({ db: t.db, redisUrl, queueName, pruneMedia: async () => 2 });
  const eventsConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const events = new QueueEvents(queueName, { connection: eventsConnection });
  try {
    await events.waitUntilReady();
    const scheduled = await maintenance.queue.getJobSchedulers();
    expect(Object.fromEntries(scheduled.map(({ key, pattern }) => [key, pattern]))).toEqual({
      "clean-up-expired": "0 3 * * *",
      "prune-media": "20 * * * *",
    });

    const job = await maintenance.queue.add("clean-up-expired", {});
    expect(await job.waitUntilFinished(events, 10_000)).toEqual({ sessions: 0, verifications: 0 });
    const prune = await maintenance.queue.add("prune-media", {});
    expect(await prune.waitUntilFinished(events, 10_000)).toEqual({ media: 2 });
  } finally {
    await events.close();
    eventsConnection.disconnect();
    await maintenance.queue.obliterate({ force: true });
    await maintenance.stop();
    await t.stop();
  }
});
