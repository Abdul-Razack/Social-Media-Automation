import { PlatformError } from "./errors.ts";
import type { PublishJob } from "./types.ts";

/** Spacing can change on the way, so only the words are compared. */
export const sameText = (a: unknown, b: string) =>
  typeof a === "string" && a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/** Where to start looking for a post. A little early, as clocks differ. */
export const searchFrom = (job: PublishJob) => new Date(job.startedAt.getTime() - 120_000);

/**
 * Sends the request that makes a post live. If an earlier try ended without a
 * clear answer, it first looks for the post, so nothing goes out twice.
 */
export async function sendOnce(job: PublishJob, steps: { find: () => Promise<string | null>; send: () => Promise<string> }) {
  if (job.progress.sending) {
    const found = await steps.find();
    if (found) return found;
  }
  await job.save({ ...job.progress, sending: true });
  try {
    return await steps.send();
  } catch (error) {
    if (error instanceof PlatformError && !error.maybeSent) await job.save({ ...job.progress, sending: false });
    throw error;
  }
}
