import { randomBytes } from "node:crypto";
import { createDb, runMigrations, sql } from "@social/db";
import type { AiClients } from "@social/providers";
import { createVault } from "@social/vault";
import { buildApp } from "../src/app.ts";
import type { SourceLimits, SourceSetup } from "../src/source-settings.ts";

export const APP_URL = "http://localhost:3000";
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://social:social@127.0.0.1:5433/social_automation_test";

export const TEST_LIMITS: SourceLimits = {
  maxSources: 3,
  refreshHours: { default: 24, min: 1, max: 168 },
  maxAgeDays: { default: 90, min: 1, max: 365 },
  retryMinutes: 60,
  readTimeoutMs: 5000,
};

export async function startTestApp(
  options: { rateLimit?: boolean; aiClients?: AiClients; read?: SourceSetup["read"] } = {},
) {
  // These tests empty the tables, so they must never run on a real database.
  if (!new URL(TEST_DATABASE_URL).pathname.endsWith("_test")) {
    throw new Error("The test database name must end in _test");
  }
  await runMigrations(TEST_DATABASE_URL);
  const { db, close } = createDb(TEST_DATABASE_URL);
  await db.execute(sql`truncate users, verifications, rate_limits cascade`);

  const vault = createVault({ masterKey: randomBytes(32).toString("base64") });
  const emails: { to: string; subject: string; text: string }[] = [];
  const app = await buildApp({
    db,
    vault,
    mailer: { send: async (message) => void emails.push(message) },
    appUrl: APP_URL,
    sessionSecret: randomBytes(32).toString("base64"),
    // No test may reach a real provider.
    aiClients: options.aiClients ?? {},
    sources: {
      read: options.read ?? (() => Promise.reject(new Error("This test has no sources."))),
      limits: TEST_LIMITS,
    },
    rateLimit: options.rateLimit ?? false,
  });

  async function call(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    options: { body?: object; cookie?: string; origin?: string | null } = {},
  ) {
    const headers: Record<string, string> = {};
    if (options.cookie) headers.cookie = options.cookie;
    if (options.origin !== null) headers.origin = options.origin ?? APP_URL;
    const response = await app.inject({ method, url, headers, payload: options.body });
    const cookie = response.cookies
      .filter((c) => c.value)
      .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
      .join("; ");
    return {
      status: response.statusCode,
      text: response.body,
      json: () => response.json(),
      headers: response.headers,
      cookie,
    };
  }

  async function signUp(name: string, password = "correct-horse-battery") {
    const email = `${name.toLowerCase()}@example.com`;
    const response = await call("POST", "/api/auth/sign-up/email", {
      body: { name, email, password },
    });
    if (response.status !== 200) throw new Error(`Signup failed: ${response.text}`);
    return { email, password, cookie: response.cookie };
  }

  return {
    db,
    vault,
    emails,
    call,
    signUp,
    async stop() {
      await app.close();
      await close();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof startTestApp>>;
