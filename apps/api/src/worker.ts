import { createDb } from "@social/db";
import { loadEnv } from "./env.ts";
import { startMaintenance } from "./maintenance.ts";
import { allowSlowConnections } from "./network.ts";
import { startSourceJobs } from "./source-jobs.ts";
import { createSourceSetup } from "./source-settings.ts";
import { createSourceStore } from "./sources.ts";

// Runs timed jobs. Writing drafts and publishing join these later.
allowSlowConnections();
const env = loadEnv();
const { db, close } = createDb(env.DATABASE_URL);
const maintenance = await startMaintenance({ db, redisUrl: env.REDIS_URL });
const sourceJobs = await startSourceJobs({
  store: createSourceStore({ db, ...createSourceSetup(env) }),
  redisUrl: env.REDIS_URL,
  checkMinutes: env.SOURCE_CHECK_MINUTES,
  concurrency: env.SOURCE_CONCURRENCY,
});
console.log("Worker is ready.");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await Promise.all([maintenance.stop(), sourceJobs.stop()]);
    await close();
    process.exit(0);
  });
}
