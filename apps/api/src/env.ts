import { z } from "zod";

const blankIsMissing = (value: unknown) => (value === "" ? undefined : value);

/** A whole number with a default, so an older .env keeps working. */
const whole = (fallback: number, min: number, max: number) =>
  z.preprocess(blankIsMissing, z.coerce.number().int().min(min).max(max).default(fallback));

const withDefault = (fallback: string) => z.preprocess(blankIsMissing, z.string().default(fallback));

const envFields = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  MASTER_KEY: z.string().min(1),
  MASTER_KEY_PREVIOUS: z.preprocess(blankIsMissing, z.string().optional()),
  SESSION_SECRET: z.string().min(32),
  APP_URL: z.url().transform((url) => new URL(url).origin),
  API_PORT: z.coerce.number().int().default(4000),
  API_HOST: z.string().default("127.0.0.1"),
  SMTP_URL: z.string().min(1),
  MAIL_FROM: z.string().min(1),

  // Sources. Each one is explained in .env.example.
  SOURCE_MAX_PER_USER: whole(20, 1, 10_000),
  SOURCE_REFRESH_HOURS: whole(24, 1, 8760),
  SOURCE_REFRESH_HOURS_MIN: whole(1, 1, 8760),
  SOURCE_REFRESH_HOURS_MAX: whole(168, 1, 8760),
  SOURCE_AGE_DAYS: whole(90, 1, 3650),
  SOURCE_AGE_DAYS_MAX: whole(365, 1, 3650),
  SOURCE_MAX_ITEMS: whole(30, 1, 500),
  SOURCE_MAX_TEXT_LENGTH: whole(20_000, 500, 200_000),
  SOURCE_MAX_MB: whole(5, 1, 50),
  SOURCE_TIMEOUT_SECONDS: whole(25, 1, 120),
  SOURCE_CHECK_MINUTES: whole(5, 1, 1440),
  SOURCE_RETRY_MINUTES: whole(60, 1, 1440),
  SOURCE_CONCURRENCY: whole(5, 1, 100),
  SOURCE_USER_AGENT: withDefault("Mozilla/5.0 (compatible; FeedReader/1.0)"),
  SOURCE_BLOCKED_SITES: withDefault("linkedin.com,lnkd.in").transform((sites) =>
    sites.split(",").map((site) => site.trim().toLowerCase()).filter(Boolean),
  ),
  SOURCE_GITHUB_API_URL: withDefault("https://api.github.com").pipe(z.url()).transform((url) => url.replace(/\/+$/, "")),
  SOURCE_GITHUB_TOKEN: z.preprocess(blankIsMissing, z.string().optional()),

  // Drafts, cards and videos. Each one is explained in .env.example.
  DRAFT_LENGTH: whole(1200, 100, 60_000),
  DRAFT_LENGTH_MIN: whole(300, 100, 60_000),
  DRAFT_LENGTH_MAX: whole(2200, 100, 60_000),
  DRAFT_HOOKS: whole(3, 1, 10),
  DRAFT_BATCH_MAX: whole(10, 1, 100),
  DRAFT_OPEN_MAX: whole(50, 1, 10_000),
  DRAFT_SOURCE_LENGTH_MIN: whole(200, 1, 10_000),
  DRAFT_SOURCE_LENGTH_MAX: whole(8000, 500, 200_000),
  DRAFT_RECENT_DAYS: whole(30, 1, 3650),
  DRAFT_COPIED_WORDS: whole(12, 4, 100),
  DRAFT_PICK_TRIES: whole(8, 1, 50),
  DRAFT_CONCURRENCY: whole(3, 1, 100),
  MEDIA_FOLDER: withDefault("data/media"),
  MEDIA_KEEP_DAYS: whole(30, 1, 3650),
  MEDIA_FONT: withDefault("Sans"),
  MEDIA_VIDEO_SECONDS: whole(8, 3, 60),
  MEDIA_FFMPEG_PATH: withDefault("ffmpeg"),

  // Weekly approval. Each one is explained in .env.example.
  REVIEW_WEEKDAY: whole(0, 0, 6),
  REVIEW_TIME: withDefault("18:00").pipe(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)),
  REVIEW_POSTS: whole(5, 1, 100),
  REVIEW_POSTS_MAX: whole(14, 1, 100),
  REVIEW_WAIT_MINUTES: whole(30, 1, 1440),
  TELEGRAM_BOT_TOKEN: z.preprocess(blankIsMissing, z.string().optional()),
  TELEGRAM_API_URL: withDefault("https://api.telegram.org").pipe(z.url()).transform((url) => url.replace(/\/+$/, "")),
  TELEGRAM_CODE_MINUTES: whole(15, 1, 1440),
});

const between = (value: number, min: number, max: number) => value >= min && value <= max;

const envSchema = envFields
  .refine((env) => between(env.SOURCE_REFRESH_HOURS, env.SOURCE_REFRESH_HOURS_MIN, env.SOURCE_REFRESH_HOURS_MAX), {
    path: ["SOURCE_REFRESH_HOURS"],
  })
  .refine((env) => between(env.DRAFT_LENGTH, env.DRAFT_LENGTH_MIN, env.DRAFT_LENGTH_MAX), {
    path: ["DRAFT_LENGTH"],
  })
  .refine((env) => env.REVIEW_POSTS <= env.REVIEW_POSTS_MAX, { path: ["REVIEW_POSTS"] })
  .refine((env) => env.SOURCE_AGE_DAYS <= env.SOURCE_AGE_DAYS_MAX, { path: ["SOURCE_AGE_DAYS"] });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // Names only. Values could be secrets and must not reach the logs.
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error(
      `These settings are missing or invalid: ${names.join(", ")}. Run \`pnpm bootstrap\`, or check .env.`,
    );
  }
  return result.data;
}
