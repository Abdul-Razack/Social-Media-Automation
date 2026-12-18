import { readFile } from "node:fs/promises";
import { composePost } from "@social/content";
import { and, asc, eq, inArray, isNotNull, lte, notExists, or, schema, type Db } from "@social/db";
import type { Media } from "@social/media";
import { PlatformError, PLATFORM_ERROR_MESSAGES, type PlatformId, type Progress, type PublishJob, type PublishResult } from "@social/platforms";
import type { Vault } from "@social/vault";
import type { MediaLinks } from "./media-links.ts";
import type { AccountStore } from "./platform-accounts.ts";
import { PostRequestError, toCard } from "./posts.ts";
import { isPublicAddress, type PublishSetup } from "./publish-settings.ts";

const { postingSettings, posts, postTargets } = schema;
type Target = typeof postTargets.$inferSelect;

/** A target being worked on is left alone this long. If the worker dies, another one takes over after it. */
const LEASE_MS = 10 * 60_000;
const GIVE_UP_MS = 8 * 60_000;
const DRY_RUN_ID = "dry-run";
const OPEN = ["scheduled", "publishing"] as const;

/** Sends posts to platforms. Every step is saved, so a crash or a lost answer never leads to a second post. */
export function createPublisher(options: {
  db: Db;
  vault: Vault;
  accounts: AccountStore;
  setup: PublishSetup;
  media: Media;
  links: MediaLinks;
}) {
  const { db, vault, accounts, setup, media } = options;
  const { limits } = setup;
  const context = (target: Target) => `progress:${target.id}`;

  /** Pausing also holds back retries. Something a platform is already working on is finished. */
  const notPaused = or(
    isNotNull(postTargets.waitingSince),
    notExists(
      db.select({ userId: postingSettings.userId }).from(postingSettings)
        .where(and(eq(postingSettings.userId, postTargets.userId), eq(postingSettings.paused, true))),
    ),
  );

  const update = (target: Target, values: Partial<typeof postTargets.$inferInsert>) =>
    db.update(postTargets).set(values).where(eq(postTargets.id, target.id));

  /** `reached` is kept up to date, so a failure can tell whether something may have gone out. */
  async function publish(target: Target, reached: { progress: Progress }): Promise<PublishResult> {
    const [post] = await db.select().from(posts).where(and(eq(posts.id, target.postId), eq(posts.userId, target.userId)));
    const account = target.accountId ? await accounts.find(target.userId, target.accountId) : null;
    if (!post?.card) throw new PlatformError("rejected");
    if (!account) throw new PlatformError("reconnect");

    const card = toCard(post.card);
    const { format, privacy } = account.options;
    const bytes = new Uint8Array(await readFile(await (format === "video" ? media.video(card) : media.card(card))));
    const { gateway, token } = await accounts.publishWith(target.userId, account);
    if (limits.dryRun) return { done: true, id: DRY_RUN_ID, url: null };

    if (target.encryptedProgress) reached.progress = JSON.parse(vault.decrypt(target.encryptedProgress, context(target)));
    const job: PublishJob = {
      platform: account.platform as PlatformId,
      accountId: account.externalId,
      details: account.details,
      token,
      text: composePost(post),
      title: post.hook || card.text,
      media: {
        format, bytes, alt: card.text,
        publicUrl: format === "image" && isPublicAddress(setup.appUrl) ? options.links.cardUrl(target.userId, post.id) : null,
      },
      privacy,
      progress: reached.progress,
      async save(progress) {
        await update(target, { encryptedProgress: vault.encrypt(JSON.stringify(progress), context(target)) });
        job.progress = reached.progress = progress;
      },
      startedAt: target.startedAt!,
      signal: AbortSignal.timeout(GIVE_UP_MS),
    };
    return gateway.publish(job);
  }

  async function recordFailure(target: Target, error: PlatformError, progress: Progress) {
    const failures = target.failures + 1;
    if (target.accountId && !error.isTemporary) {
      const account = await accounts.find(target.userId, target.accountId);
      if (account && (error.kind === "reconnect" || error.kind === "no_access")) {
        await accounts.recordProblem(target.userId, account.connectionId, error.kind);
      }
    }
    if (!error.isTemporary || failures >= limits.tries) {
      const { sending, session, container } = progress;
      const unclear = error.maybeSent && (sending || session || container) ? ` ${PLATFORM_ERROR_MESSAGES.unconfirmed}` : "";
      await update(target, { status: "failed", failures, waitingSince: null, error: `${error.message}${unclear}` });
      return null;
    }
    const waitMs = Math.max(error.retryAfterMs ?? 0, limits.retryMinutes * 60_000 * 2 ** (failures - 1));
    const nextTryAt = new Date(Date.now() + waitMs);
    await update(target, { failures, waitingSince: null, error: error.message, nextTryAt });
    return nextTryAt;
  }

  return {
    /** Targets that can be worked on now, including ones another worker left behind. */
    async listDue(max: number, now = new Date()) {
      return db
        .select({ id: postTargets.id })
        .from(postTargets)
        .where(and(inArray(postTargets.status, [...OPEN]), lte(postTargets.nextTryAt, now), notPaused))
        .orderBy(asc(postTargets.nextTryAt))
        .limit(max);
    },

    /** Does one round of work. Returns when to continue, or null when it's finished either way. */
    async run(id: string, now = new Date()): Promise<Date | null> {
      // Whoever moves nextTryAt first has it. Everyone else finds nothing to do.
      const [target] = await db
        .update(postTargets)
        .set({ status: "publishing", nextTryAt: new Date(now.getTime() + LEASE_MS) })
        .where(and(eq(postTargets.id, id), inArray(postTargets.status, [...OPEN]), lte(postTargets.nextTryAt, now), notPaused))
        .returning();
      if (!target) return null;
      if (!target.startedAt) {
        target.startedAt = now;
        await update(target, { startedAt: now });
      }
      let result: PublishResult;
      const reached: { progress: Progress } = { progress: {} };
      try {
        result = await publish(target, reached);
      } catch (error) {
        if (!(error instanceof PlatformError)) console.error("Publishing failed:", (error as Error).message);
        const known = error instanceof PlatformError ? error : new PlatformError("unavailable", { maybeSent: true });
        return recordFailure(target, known, reached.progress);
      }
      if (result.done) {
        await update(target, {
          status: "published", externalId: result.id, url: result.url, publishedAt: new Date(), error: null, waitingSince: null,
          encryptedProgress: null,
        });
        if (target.accountId) {
          const account = await accounts.find(target.userId, target.accountId);
          if (account) await accounts.recordProblem(target.userId, account.connectionId, null);
        }
        return null;
      }
      const waitingSince = target.waitingSince ?? now;
      if (now.getTime() - waitingSince.getTime() > limits.confirmMinutes * 60_000) {
        await update(target, { status: "failed", waitingSince: null, error: PLATFORM_ERROR_MESSAGES.unconfirmed });
        return null;
      }
      const nextTryAt = new Date(Date.now() + result.waitMs);
      await update(target, { waitingSince, nextTryAt, error: null });
      return nextTryAt;
    },

    /** Tries a failed one again. It keeps its progress, so it first checks what happened last time. */
    async retry(userId: string, id: string) {
      const [target] = await db.select().from(postTargets).where(and(eq(postTargets.id, id), eq(postTargets.userId, userId)));
      if (!target) return false;
      // The account may have been removed and connected again since.
      const account = await accounts.findByPlatform(userId, target.platform, target.accountExternalId);
      if (!account) throw new PostRequestError("That account is no longer connected. Connect it again first.");
      // The user was asked to look first, so this tells a platform that can't look for itself that they did.
      const progress = target.encryptedProgress
        ? { ...JSON.parse(vault.decrypt(target.encryptedProgress, context(target))), retriedByUser: true }
        : null;
      const [changed] = await db
        .update(postTargets)
        .set({
          status: "scheduled", accountId: account.id, failures: 0, error: null, alertedAt: null, waitingSince: null, nextTryAt: new Date(),
          ...(progress && { encryptedProgress: vault.encrypt(JSON.stringify(progress), context(target)) }),
        })
        .where(and(eq(postTargets.id, id), eq(postTargets.status, "failed")))
        .returning({ id: postTargets.id });
      if (!changed) throw new PostRequestError("This one isn't waiting for another try.");
      return true;
    },
  };
}

export const isDryRun = (target: Pick<Target, "externalId">) => target.externalId === DRY_RUN_ID;
export type Publisher = ReturnType<typeof createPublisher>;
