import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { ContentSettings, PreferenceLimits } from "@social/content";
import { createMedia, type Media } from "@social/media";
import { createSafeFetch } from "@social/sources";
import type { Env } from "./env.ts";

const PROJECT_FOLDER = join(import.meta.dirname, "../../..");
const CHROME_PLACES = [
  "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

/** Screenshots of websites need a Chrome. Without one, posts use README pictures or the quote card. */
function findChrome(setting?: string) {
  if (setting === "off") return undefined;
  return setting || CHROME_PLACES.find((path) => existsSync(path));
}

/**
 * Fetches a picture from its link when a card is drawn, with the same protections as
 * reading a source. Pictures are bigger than pages, so they get more room.
 */
function pictureLoader(env: Env) {
  const fetch = createSafeFetch({
    userAgent: env.SOURCE_USER_AGENT, timeoutMs: 15_000, maxBytes: 15 * 1024 * 1024, blockedHosts: env.SOURCE_BLOCKED_SITES,
  });
  return async (url: string) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    return response?.status === 200 ? response.bytes : null;
  };
}

export interface DraftLimits {
  maxBatch: number;
  maxOpen: number;
  minSourceLength: number;
  pickTries: number;
}

export interface DraftSetup {
  content: ContentSettings;
  preferenceLimits: PreferenceLimits;
  limits: DraftLimits;
  media: Media;
}

/** Turns the DRAFT_ and MEDIA_ settings in .env into what the app needs. */
export function createDraftSetup(env: Env): DraftSetup {
  return {
    content: {
      hookCount: env.DRAFT_HOOKS,
      maxSourceLength: env.DRAFT_SOURCE_LENGTH_MAX,
      recentDays: env.DRAFT_RECENT_DAYS,
      copiedWords: env.DRAFT_COPIED_WORDS,
    },
    preferenceLimits: {
      maxLength: { default: env.DRAFT_LENGTH, min: env.DRAFT_LENGTH_MIN, max: env.DRAFT_LENGTH_MAX },
    },
    limits: {
      maxBatch: env.DRAFT_BATCH_MAX,
      maxOpen: env.DRAFT_OPEN_MAX,
      minSourceLength: env.DRAFT_SOURCE_LENGTH_MIN,
      pickTries: env.DRAFT_PICK_TRIES,
    },
    media: createMedia({
      folder: isAbsolute(env.MEDIA_FOLDER) ? env.MEDIA_FOLDER : join(PROJECT_FOLDER, env.MEDIA_FOLDER),
      ffmpegPath: env.MEDIA_FFMPEG_PATH,
      seconds: env.MEDIA_VIDEO_SECONDS,
      font: env.MEDIA_FONT,
      chromePath: findChrome(env.MEDIA_CHROME_PATH),
      loadPicture: pictureLoader(env),
    }),
  };
}
