import { isAbsolute, join } from "node:path";
import type { ContentSettings, PreferenceLimits } from "@social/content";
import { createMedia, type Media } from "@social/media";
import type { Env } from "./env.ts";

const PROJECT_FOLDER = join(import.meta.dirname, "../../..");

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
    }),
  };
}
