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
import { createMediaLinks } from "./media-links.ts";
import { allowSlowConnections } from "./network.ts";
import { createNoticeSender } from "./notices.ts";
import { createAccountStore } from "./platform-accounts.ts";
import { startPlanJobs } from "./plan-jobs.ts";
import { createPlanner } from "./planner.ts";
import { createPlanStore, planLimits } from "./plans.ts";
import { createPostStore, toCard } from "./posts.ts";
import { createPreferenceStore } from "./preferences.ts";
import { createPublishQueue, startPublishJobs } from "./publish-jobs.ts";
import { createPublishSetup } from "./publish-settings.ts";
import { createPublisher } from "./publisher.ts";
import { createAnnouncer, createReviewQueue, startReviewJobs } from "./review-jobs.ts";
import { createReviewStore, reviewLimits } from "./reviews.ts";
import { createSchedule } from "./schedule.ts";
import { startSourceJobs } from "./source-jobs.ts";
import { createSourceSetup } from "./source-settings.ts";
import { createSourceStore } from "./sources.ts";
import { createGithubTokenStore } from "./github-tokens.ts";
import { createPictureFinder } from "./pictures.ts";
import { createTelegramBot, startTelegramPolling } from "./telegram-bot.ts";
import { createTelegramLinks } from "./telegram-links.ts";
import { createWriter } from "./writer.ts";

// Runs timed jobs and slow work.
allowSlowConnections();
const env = loadEnv();
const { db, close } = createDb(env.DATABASE_URL);
const sources = createSourceSetup(env);
const drafts = createDraftSetup(env);
const preferences = createPreferenceStore(db, drafts.preferenceLimits);
const publishing = createPublishSetup(env);
const schedule = createSchedule({ db, limits: publishing.limits });
const posts = createPostStore({ db, preferences, setup: drafts, schedule });
const vault = createVault({ masterKey: env.MASTER_KEY, previousKey: env.MASTER_KEY_PREVIOUS });

const plans = createPlanStore({ db, schedule, limits: planLimits(env) });
const reviews = createReviewStore({ db, posts, limits: reviewLimits(env), plans });
const mailer = createMailer({ smtpUrl: env.SMTP_URL, from: env.MAIL_FROM });
const reviewQueue = createReviewQueue(env.REDIS_URL);
const draftQueue = createDraftQueue(env.REDIS_URL);
const publishQueue = createPublishQueue(env.REDIS_URL);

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
const githubTokens = createGithubTokenStore({ db, vault, apiUrl: sources.githubApiUrl });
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
  pictures: createPictureFinder({ media: drafts.media, blockedHosts: env.SOURCE_BLOCKED_SITES }),
});

const jobs: { stop: () => Promise<void> }[] = await Promise.all([
  startMaintenance({
    db,
    redisUrl: env.REDIS_URL,
    // Keeps only what posts not yet published need. Pictures from links were never stored.
    pruneMedia: async () => drafts.media.prune((await posts.cardsInUse()).map((card) => toCard({ ...card, pictureOff: false }))),
  }),
  startSourceJobs({
    store: createSourceStore({
      db,
      ...sources,
      githubToken: githubTokens.get,
    }),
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
      mailer,
      bot,
      appUrl: env.APP_URL,
    }),
    bot,
    queueDrafts: draftQueue.add,
    redisUrl: env.REDIS_URL,
    queue: reviewQueue,
  }),
  startPublishJobs({
    schedule,
    publisher: createPublisher({
      db, vault, setup: publishing, media: drafts.media,
      accounts: createAccountStore({ db, vault, setup: publishing }),
      links: createMediaLinks(vault, env.APP_URL),
    }),
    redisUrl: env.REDIS_URL,
    concurrency: env.PUBLISH_CONCURRENCY,
    queue: publishQueue,
  }),
  startPlanJobs({
    planner: createPlanner({ db, store: plans, posts, reviews, schedule, limits: planLimits(env) }),
    notices: createNoticeSender({ db, mailer, bot, appUrl: env.APP_URL, tries: env.NOTICE_TRIES }),
    queueDrafts: draftQueue.add,
    redisUrl: env.REDIS_URL,
  }),
]);
if (telegram && bot) jobs.push(startTelegramPolling({ telegram, bot }));
if (publishing.limits.dryRun) console.log("Test mode: nothing is really posted.");
console.log("Worker is ready.");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await Promise.all(jobs.map((job) => job.stop()));
    await Promise.all([reviewQueue.stop(), draftQueue.stop(), publishQueue.stop()]);
    await close();
    process.exit(0);
  });
}
