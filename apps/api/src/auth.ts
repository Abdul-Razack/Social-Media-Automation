import { schema, type Db } from "@social/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { Mailer } from "./mailer.ts";

function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export interface AuthOptions {
  db: Db;
  mailer: Mailer;
  appUrl: string;
  secret: string;
  rateLimit: boolean;
  onMailError: (error: unknown) => void;
}

export function createAuth(options: AuthOptions) {
  return betterAuth({
    appName: "Social Automation",
    baseURL: options.appUrl,
    basePath: "/api/auth",
    secret: options.secret,
    trustedOrigins: [options.appUrl],
    telemetry: { enabled: false },
    database: drizzleAdapter(options.db, {
      provider: "pg",
      schema: {
        user: schema.users,
        session: schema.sessions,
        account: schema.loginAccounts,
        verification: schema.verifications,
        rateLimit: schema.rateLimits,
      },
    }),
    user: {
      additionalFields: {
        timeZone: { type: "string", required: false, defaultValue: "UTC" },
        // input: false stops people from choosing their own plan at signup.
        plan: { type: "string", required: false, defaultValue: "free", input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // The browser sends its time zone at signup. Posts are planned with it later.
          before: async (user) => ({
            data: { ...user, timeZone: isTimeZone(user.timeZone) ? user.timeZone : "UTC" },
          }),
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      // Not awaited: a slower reply would reveal which emails have an account.
      sendResetPassword: async ({ user, url }) => {
        options.mailer
          .send({
            to: user.email,
            subject: "Reset your password",
            text: [
              `Hi ${user.name},`,
              "",
              "Open this link to choose a new password. It works for 1 hour:",
              url,
              "",
              "If you didn't ask for this, you can ignore this email.",
            ].join("\n"),
          })
          .catch(options.onMailError);
      },
    },
    // Reset tokens are stored hashed, so a database leak can't be used to log in.
    verification: { storeIdentifier: "hashed" },
    session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24 },
    rateLimit: { enabled: options.rateLimit, storage: "database", window: 60, max: 100 },
  });
}

export type Auth = ReturnType<typeof createAuth>;
