import type { Vault } from "@social/vault";

const CONTEXT = "media-link";
const LIFETIME_MS = 60 * 60_000;

/**
 * Short-lived addresses for platforms that fetch an image themselves. The key
 * is encrypted, so nobody can make one or guess which post it belongs to.
 */
export function createMediaLinks(vault: Vault, appUrl: string) {
  return {
    cardUrl(userId: string, postId: string, now = Date.now()) {
      const key = vault.encrypt(JSON.stringify([userId, postId, now + LIFETIME_MS]), CONTEXT);
      return `${appUrl}/api/media/card.jpg?${new URLSearchParams({ key })}`;
    },
    read(key: string, now = Date.now()) {
      try {
        const [userId, postId, expires] = JSON.parse(vault.decrypt(key, CONTEXT)) as [string, string, number];
        return expires > now ? { userId, postId } : null;
      } catch {
        return null;
      }
    },
  };
}

export type MediaLinks = ReturnType<typeof createMediaLinks>;
