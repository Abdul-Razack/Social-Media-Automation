import { createDb } from "@social/db";
import { createTelegram } from "@social/telegram";
import { createVault } from "@social/vault";
import { buildApp } from "./app.ts";
import { createDraftQueue } from "./draft-jobs.ts";
import { createDraftSetup } from "./draft-settings.ts";
import { loadEnv } from "./env.ts";
import { loggerOptions } from "./logging.ts";
import { createMailer } from "./mailer.ts";
import { allowSlowConnections } from "./network.ts";
import { planLimits } from "./plans.ts";
import { createPublishQueue } from "./publish-jobs.ts";
import { createPublishSetup } from "./publish-settings.ts";
import { createReviewQueue } from "./review-jobs.ts";
import { reviewLimits } from "./reviews.ts";
import { createSourceSetup } from "./source-settings.ts";

allowSlowConnections();
const env = loadEnv();
const { db, close } = createDb(env.DATABASE_URL);

const draftQueue = createDraftQueue(env.REDIS_URL);
const reviewQueue = createReviewQueue(env.REDIS_URL);
const publishQueue = createPublishQueue(env.REDIS_URL);

const app = await buildApp({
  db,
  vault: createVault({ masterKey: env.MASTER_KEY, previousKey: env.MASTER_KEY_PREVIOUS }),
  mailer: createMailer({ smtpUrl: env.SMTP_URL, from: env.MAIL_FROM }),
  sources: createSourceSetup(env),
  drafts: createDraftSetup(env),
  queueDrafts: draftQueue.add,
  reviews: reviewLimits(env),
  checkReviews: reviewQueue.checkNow,
  plans: planLimits(env),
  publishing: createPublishSetup(env),
  checkPublishing: publishQueue.checkNow,
  telegram: {
    client: env.TELEGRAM_BOT_TOKEN ? createTelegram({ token: env.TELEGRAM_BOT_TOKEN, apiUrl: env.TELEGRAM_API_URL }) : null,
    codeMinutes: env.TELEGRAM_CODE_MINUTES,
  },
  appUrl: env.APP_URL,
  sessionSecret: env.SESSION_SECRET,
  logger: loggerOptions,
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    await Promise.all([draftQueue.stop(), reviewQueue.stop(), publishQueue.stop()]);
    await close();
    process.exit(0);
  });
}

await app.listen({ port: env.API_PORT, host: env.API_HOST });
