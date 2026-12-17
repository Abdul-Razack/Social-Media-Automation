import { createDb } from "@social/db";
import { createVault } from "@social/vault";
import { buildApp } from "./app.ts";
import { loadEnv } from "./env.ts";
import { loggerOptions } from "./logging.ts";
import { createMailer } from "./mailer.ts";

const env = loadEnv();
const { db, close } = createDb(env.DATABASE_URL);

const app = await buildApp({
  db,
  vault: createVault({ masterKey: env.MASTER_KEY, previousKey: env.MASTER_KEY_PREVIOUS }),
  mailer: createMailer({ smtpUrl: env.SMTP_URL, from: env.MAIL_FROM }),
  appUrl: env.APP_URL,
  sessionSecret: env.SESSION_SECRET,
  logger: loggerOptions,
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    await close();
    process.exit(0);
  });
}

await app.listen({ port: env.API_PORT, host: env.API_HOST });
