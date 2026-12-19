import { createSafeFetch, createSourceReader } from "@social/sources";
import type { Env } from "./env.ts";

export interface Range {
  default: number;
  min: number;
  max: number;
}

export interface SourceLimits {
  maxSources: number;
  refreshHours: Range;
  maxAgeDays: Range;
  retryMinutes: number;
  readTimeoutMs: number;
}

/** Turns the SOURCE_ settings in .env into the reader and the limits. */
export function createSourceSetup(env: Env) {
  const readTimeoutMs = env.SOURCE_TIMEOUT_SECONDS * 1000;
  const limits: SourceLimits = {
    maxSources: env.SOURCE_MAX_PER_USER,
    refreshHours: {
      default: env.SOURCE_REFRESH_HOURS,
      min: env.SOURCE_REFRESH_HOURS_MIN,
      max: env.SOURCE_REFRESH_HOURS_MAX,
    },
    maxAgeDays: { default: env.SOURCE_AGE_DAYS, min: 1, max: env.SOURCE_AGE_DAYS_MAX },
    retryMinutes: env.SOURCE_RETRY_MINUTES,
    readTimeoutMs,
  };
  const read = createSourceReader({
    fetch: createSafeFetch({
      userAgent: env.SOURCE_USER_AGENT,
      timeoutMs: readTimeoutMs,
      maxBytes: env.SOURCE_MAX_MB * 1024 * 1024,
      blockedHosts: env.SOURCE_BLOCKED_SITES,
    }),
    settings: {
      maxItems: env.SOURCE_MAX_ITEMS,
      maxTextLength: env.SOURCE_MAX_TEXT_LENGTH,
      userAgent: env.SOURCE_USER_AGENT,
      githubApiUrl: env.SOURCE_GITHUB_API_URL,
      githubToken: env.SOURCE_GITHUB_TOKEN,
    },
  });
  return {
    read, limits, githubApiUrl: env.SOURCE_GITHUB_API_URL, userAgent: env.SOURCE_USER_AGENT, blockedHosts: env.SOURCE_BLOCKED_SITES,
  };
}

export type SourceSetup = ReturnType<typeof createSourceSetup>;
