import { createDb } from "@social/db";
import { loadEnv } from "./env.ts";
import { startMaintenance } from "./maintenance.ts";

// Runs timed jobs. Fetching sources, writing drafts and publishing join this later.
const env = loadEnv();
const { db, close } = createDb(env.DATABASE_URL);
const maintenance = await startMaintenance({ db, redisUrl: env.REDIS_URL });
console.log("Worker is ready.");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await maintenance.stop();
    await close();
    process.exit(0);
  });
}
