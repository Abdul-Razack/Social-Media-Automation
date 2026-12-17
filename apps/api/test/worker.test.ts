import { randomUUID } from "node:crypto";
import { QueueEvents } from "bullmq";
import { Redis } from "ioredis";
import { expect, it } from "vitest";
import { startMaintenance } from "../src/maintenance.ts";
import { startTestApp } from "./helpers.ts";

const redisUrl = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6380";

it("plans the nightly cleanup and runs a job through the real queue", async () => {
  const t = await startTestApp();
  // A name of its own, so a worker running on this machine can't take the job.
  const queueName = `test-${randomUUID()}`;
  const maintenance = await startMaintenance({ db: t.db, redisUrl, queueName });
  const eventsConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const events = new QueueEvents(queueName, { connection: eventsConnection });
  try {
    await events.waitUntilReady();
    const [scheduled] = await maintenance.queue.getJobSchedulers();
    expect(scheduled?.pattern).toBe("0 3 * * *");

    const job = await maintenance.queue.add("clean-up-expired", {});
    expect(await job.waitUntilFinished(events, 10_000)).toEqual({ sessions: 0, verifications: 0, media: 0 });
  } finally {
    await events.close();
    eventsConnection.disconnect();
    await maintenance.queue.obliterate({ force: true });
    await maintenance.stop();
    await t.stop();
  }
});
