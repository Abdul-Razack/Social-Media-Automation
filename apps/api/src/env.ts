import { z } from "zod";

const blankIsMissing = (value: unknown) => (value === "" ? undefined : value);

const envSchema = z.object({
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
});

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
