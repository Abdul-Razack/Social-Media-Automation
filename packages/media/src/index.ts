import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderCard, type Card } from "./card.ts";
import { renderVideo, type VideoSettings } from "./video.ts";

export { renderCard, type Card } from "./card.ts";

/** Change this when the look changes, so cards and videos made before are made again. */
const DESIGN = 2;

export interface MediaSettings extends VideoSettings {
  folder: string;
}

/**
 * Makes quote cards and videos when they're first asked for, and keeps them on
 * disk. The file name comes from the content, so a changed card is a new file,
 * and any file can be deleted and made again.
 */
export function createMedia(settings: MediaSettings) {
  const running = new Map<string, Promise<string>>();
  let lastVideo: Promise<unknown> = Promise.resolve();

  async function ensure(card: Card, extension: "jpg" | "mp4", make: (target: string) => Promise<unknown>) {
    const recipe = JSON.stringify([DESIGN, card, extension, settings.font, extension === "mp4" && settings.seconds]);
    const path = join(settings.folder, `${createHash("sha256").update(recipe).digest("hex")}.${extension}`);
    const exists = await stat(path).then(() => true, () => false);
    if (exists) {
      // Shows the nightly cleanup that it's still in use.
      await utimes(path, new Date(), new Date()).catch(() => {});
      return path;
    }
    let job = running.get(path);
    if (!job) {
      job = (async () => {
        await mkdir(settings.folder, { recursive: true });
        // Written under another name first, so nobody is sent half a file.
        const partial = join(settings.folder, `${randomUUID()}.partial`);
        try {
          await make(partial);
          await rename(partial, path);
        } finally {
          await rm(partial, { force: true });
        }
        return path;
      })().finally(() => running.delete(path));
      running.set(path, job);
    }
    return job;
  }

  return {
    card: (card: Card) =>
      ensure(card, "jpg", async (target) => writeFile(target, await renderCard(card, settings.font))),

    /** One at a time, because each one keeps the processor busy. */
    video: (card: Card) =>
      ensure(card, "mp4", (target) => {
        const job = lastVideo.then(() => renderVideo(card, target, settings));
        lastVideo = job.catch(() => {});
        return job;
      }),

    /** Deletes files nobody has opened for a while. */
    async prune(keepDays: number, now = Date.now()) {
      const names = await readdir(settings.folder).catch(() => [] as string[]);
      let removed = 0;
      for (const name of names) {
        const path = join(settings.folder, name);
        const info = await stat(path).catch(() => null);
        if (!info || now - info.mtimeMs < keepDays * 86_400_000) continue;
        await rm(path, { force: true });
        removed++;
      }
      return removed;
    },
  };
}

export type Media = ReturnType<typeof createMedia>;
