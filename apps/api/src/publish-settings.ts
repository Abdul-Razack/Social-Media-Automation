import { createBuffer, createGoogle, createLinkedin, createMeta, findPlatform, type Format, type Gateway } from "@social/platforms";
import type { Env } from "./env.ts";

export interface PublishLimits {
  /** The days and times until a user picks their own. */
  weekdays: number[];
  times: string[];
  maxTimes: number;
  tries: number;
  retryMinutes: number;
  /** A post later than this waits for its next free time instead. */
  lateHours: number;
  confirmMinutes: number;
  signInMinutes: number;
  /** Does everything except posting. */
  dryRun: boolean;
}

export interface PublishSetup {
  gateways: Gateway[];
  limits: PublishLimits;
  appUrl: string;
}

const pair = (clientId?: string, clientSecret?: string) => (clientId && clientSecret ? { clientId, clientSecret } : undefined);

export const createPublishSetup = (env: Env): PublishSetup => ({
  gateways: [
    createLinkedin({ version: env.LINKEDIN_API_VERSION, app: pair(env.LINKEDIN_CLIENT_ID, env.LINKEDIN_CLIENT_SECRET) }),
    // Two ways to LinkedIn would only confuse people, so Buffer is left out once LinkedIn's own app is set up.
    ...(env.BUFFER_CLIENT_ID || !env.LINKEDIN_CLIENT_ID ? [createBuffer(pair(env.BUFFER_CLIENT_ID, env.BUFFER_CLIENT_SECRET))] : []),
    createMeta({ version: env.META_API_VERSION, app: pair(env.META_APP_ID, env.META_APP_SECRET), configId: env.META_CONFIG_ID }),
    createGoogle(pair(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET)),
  ],
  limits: {
    weekdays: env.PUBLISH_WEEKDAYS,
    times: env.PUBLISH_TIMES,
    maxTimes: env.PUBLISH_TIMES_MAX,
    tries: env.PUBLISH_TRIES,
    retryMinutes: env.PUBLISH_RETRY_MINUTES,
    lateHours: env.PUBLISH_LATE_HOURS,
    confirmMinutes: env.PUBLISH_CONFIRM_MINUTES,
    signInMinutes: env.SIGN_IN_MINUTES,
    dryRun: env.PUBLISH_DRY_RUN,
  },
  appUrl: env.APP_URL,
});

/** Other companies' servers can only fetch our files from a real website address. */
export function isPublicAddress(appUrl: string) {
  const { protocol, hostname } = new URL(appUrl);
  return protocol === "https:" && hostname.includes(".") && !/^[\d.]+$/.test(hostname) && !/\.(local|localhost|internal)$/.test(hostname);
}

/** What can be posted to a platform from this server. The first one is the starting choice. */
export function formatsFor(platform: string, appUrl: string): Format[] {
  const formats: Format[] = [...(findPlatform(platform)?.formats ?? [])];
  // Instagram fetches images itself, but takes videos straight from us.
  return platform === "instagram" && !isPublicAddress(appUrl) ? formats.filter((format) => format !== "image") : formats;
}
