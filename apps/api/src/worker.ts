import { createDb } from "@social/db";
import { createAiClients } from "@social/providers";
import { createVault } from "@social/vault";
import { createConnectionStore } from "./connections.ts";
import { startDraftJobs } from "./draft-jobs.ts";
import { createDraftSetup } from "./draft-settings.ts";
import { createDraftWriter } from "./draft-writer.ts";
import { loadEnv } from "./env.ts";
import { startMaintenance } from "./maintenance.ts";
import { allowSlowConnections } from "./network.ts";
import { createPostStore } from "./posts.ts";
import { createPreferenceStore } from "./preferences.ts";
import { startSourceJobs } from "./source-jobs.ts";
import { createSourceSetup } from "./source-settings.ts";
import { createSourceStore } from "./sources.ts";
import { createWriter } from "./writer.ts";

// Runs timed jobs and slow work. Publishing joins these later.
allowSlowConnections();
const env = loadEnv();
const { db, close } = createDb(env.DATABASE_URL);
const sources = createSourceSetup(env);
const drafts = createDraftSetup(env);
const preferences = createPreferenceStore(db, drafts.preferenceLimits);
const posts = createPostStore({ db, preferences, setup: drafts });
const vault = createVault({ masterKey: env.MASTER_KEY, previousKey: env.MASTER_KEY_PREVIOUS });

const jobs = await Promise.all([
  startMaintenance({
    db,
    redisUrl: env.REDIS_URL,
    pruneMedia: () => drafts.media.prune(env.MEDIA_KEEP_DAYS),
  }),
  startSourceJobs({
    store: createSourceStore({ db, ...sources }),
    redisUrl: env.REDIS_URL,
    checkMinutes: env.SOURCE_CHECK_MINUTES,
    concurrency: env.SOURCE_CONCURRENCY,
  }),
  startDraftJobs({
    store: posts,
    write: createDraftWriter({
      store: posts,
      preferences,
      writer: createWriter({
        store: createConnectionStore(db, vault),
        clients: createAiClients(),
        onFailure: (details) => console.warn("An AI connection failed:", details),
      }),
      read: sources.read,
      readTimeoutMs: sources.limits.readTimeoutMs,
      setup: drafts,
    }),
    redisUrl: env.REDIS_URL,
    concurrency: env.DRAFT_CONCURRENCY,
  }),
]);
console.log("Worker is ready.");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await Promise.all(jobs.map((job) => job.stop()));
    await close();
    process.exit(0);
  });
}
