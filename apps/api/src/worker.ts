import { createDb } from "@social/db";
import { createAiClients } from "@social/providers";
import { createTelegram } from "@social/telegram";
import { createVault } from "@social/vault";
import { createConnectionStore } from "./connections.ts";
import { createDraftQueue, startDraftJobs } from "./draft-jobs.ts";
import { createDraftSetup } from "./draft-settings.ts";
import { createDraftWriter } from "./draft-writer.ts";
import { loadEnv } from "./env.ts";
import { createMailer } from "./mailer.ts";
import { startMaintenance } from "./maintenance.ts";
import { allowSlowConnections } from "./network.ts";
import { createPostStore } from "./posts.ts";
import { createPreferenceStore } from "./preferences.ts";
import { createAnnouncer, createReviewQueue, startReviewJobs } from "./review-jobs.ts";
import { createReviewStore, reviewLimits } from "./reviews.ts";
import { startSourceJobs } from "./source-jobs.ts";
import { createSourceSetup } from "./source-settings.ts";
import { createSourceStore } from "./sources.ts";
import { createTelegramBot, startTelegramPolling } from "./telegram-bot.ts";
import { createTelegramLinks } from "./telegram-links.ts";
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

const reviews = createReviewStore({ db, posts, limits: reviewLimits(env) });
const reviewQueue = createReviewQueue(env.REDIS_URL);
const draftQueue = createDraftQueue(env.REDIS_URL);

const telegram = env.TELEGRAM_BOT_TOKEN
  ? createTelegram({ token: env.TELEGRAM_BOT_TOKEN, apiUrl: env.TELEGRAM_API_URL })
  : null;
const bot =
  telegram &&
  createTelegramBot({
    db,
    telegram,
    links: createTelegramLinks(db, env.TELEGRAM_CODE_MINUTES),
    posts,
    media: drafts.media,
    appUrl: env.APP_URL,
    queueWaiting: reviewQueue.sendWaiting,
    queueDrafts: draftQueue.add,
  });
const writeDraft = createDraftWriter({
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
});

const jobs: { stop: () => Promise<void> }[] = await Promise.all([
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
    async write(userId, postId) {
      try {
        await writeDraft(userId, postId);
      } finally {
        // This may have been the last draft a review was waiting for.
        await reviewQueue.checkNow();
      }
    },
    redisUrl: env.REDIS_URL,
    concurrency: env.DRAFT_CONCURRENCY,
  }),
  startReviewJobs({
    reviews,
    announcer: createAnnouncer({
      reviews,
      mailer: createMailer({ smtpUrl: env.SMTP_URL, from: env.MAIL_FROM }),
      bot,
      appUrl: env.APP_URL,
    }),
    bot,
    queueDrafts: draftQueue.add,
    redisUrl: env.REDIS_URL,
    queue: reviewQueue,
  }),
]);
if (telegram && bot) jobs.push(startTelegramPolling({ telegram, bot }));
console.log("Worker is ready.");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await Promise.all(jobs.map((job) => job.stop()));
    await Promise.all([reviewQueue.stop(), draftQueue.stop()]);
    await close();
    process.exit(0);
  });
}
