import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb, runMigrations, sql } from "@social/db";
import type { Gateway } from "@social/platforms";
import type { AiClients } from "@social/providers";
import { createMedia } from "@social/media";
import { createVault } from "@social/vault";
import { buildApp } from "../src/app.ts";
import type { DraftSetup } from "../src/draft-settings.ts";
import type { PlanLimits } from "../src/plans.ts";
import type { PublishLimits } from "../src/publish-settings.ts";
import type { ReviewLimits } from "../src/reviews.ts";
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

export const TEST_REVIEWS: ReviewLimits = { weekday: 0, time: "18:00", posts: 3, maxPosts: 5, waitMinutes: 30 };

export const TEST_PUBLISHING: PublishLimits = {
  weekdays: [1, 2, 3, 4, 5], times: ["09:00"], maxTimes: 3, tries: 3, retryMinutes: 5, lateHours: 6, confirmMinutes: 30,
  signInMinutes: 15, dryRun: false,
};

export const TEST_PLANS: PlanLimits = { days: 30, maxDays: 60, maxWeekly: 6, draftsAhead: 4, fillHours: 24, remindHours: 15 };

export async function startTestApp(
  options: {
    rateLimit?: boolean;
    aiClients?: AiClients;
    read?: SourceSetup["read"];
    gateways?: Gateway[];
    githubFetch?: typeof fetch;
    searchFetch?: typeof fetch;
    /** Pretend pictures on the web, by link. */
    pictures?: Record<string, Uint8Array>;
  } = {},
) {
  // These tests empty the tables, so they must never run on a real database.
  if (!new URL(TEST_DATABASE_URL).pathname.endsWith("_test")) {
    throw new Error("The test database name must end in _test");
  }
  await runMigrations(TEST_DATABASE_URL);
  const { db, close } = createDb(TEST_DATABASE_URL);
  await db.execute(sql`truncate users, verifications, rate_limits cascade`);

  const vault = createVault({ masterKey: randomBytes(32).toString("base64") });
  const mediaFolder = await mkdtemp(join(tmpdir(), "social-test-"));
  const drafts: DraftSetup = {
    content: { hookCount: 3, maxSourceLength: 8000, recentDays: 30, copiedWords: 12 },
    preferenceLimits: { maxLength: { default: 1200, min: 300, max: 2200 } },
    limits: { maxBatch: 5, maxOpen: 6, minSourceLength: 50, pickTries: 4 },
    media: createMedia({
      folder: mediaFolder, ffmpegPath: "ffmpeg", seconds: 1, font: "Sans",
      loadPicture: async (url) => options.pictures?.[url] ?? null,
    }),
  };
  const queued: { id: string; userId: string }[] = [];
  const reviewChecks: number[] = [];
  const publishChecks: number[] = [];
  const publishing = { gateways: options.gateways ?? [], limits: TEST_PUBLISHING, appUrl: APP_URL };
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
      githubApiUrl: "https://api.github.test",
      userAgent: "SocialTest/1.0",
      blockedHosts: [],
    },
    githubFetch: options.githubFetch ?? (() => Promise.reject(new Error("This test has no GitHub."))),
    searchFetch: options.searchFetch ?? (() => Promise.reject(new Error("This test has no search."))),
    drafts,
    reviews: TEST_REVIEWS,
    checkReviews: async () => void reviewChecks.push(Date.now()),
    plans: TEST_PLANS,
    publishing,
    checkPublishing: async () => void publishChecks.push(Date.now()),
    telegram: { client: { getMe: async () => ({ id: 1, username: "test_bot" }) }, codeMinutes: 15 },
    queueDrafts: async (posts) => void queued.push(...posts),
    rateLimit: options.rateLimit ?? false,
  });

  async function call(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    options: { body?: object; cookie?: string; origin?: string | null; headers?: Record<string, string> } = {},
  ) {
    const headers: Record<string, string> = { ...options.headers };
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
    drafts,
    queued,
    reviewChecks,
    publishChecks,
    publishing,
    emails,
    call,
    signUp,
    async stop() {
      await app.close();
      await close();
      await rm(mediaFolder, { recursive: true, force: true });
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof startTestApp>>;
