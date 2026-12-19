import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { renderCard, type Card } from "./card.ts";
import { takeScreenshot } from "./screenshot.ts";
import { renderVideo, type VideoSettings } from "./video.ts";

export { renderCard, type Card } from "./card.ts";

/** Screenshots are named after what's in them, so nothing else can be passed off as one. */
const PICTURE_NAME = /^pic-[a-f\d]{64}\.jpg$/;
/** Smaller than this, a picture is an icon or a logo, not a screen. */
const MIN_PICTURE = { width: 500, height: 250 };
/** Pictures fetched from links are held in memory for a short while, never written to disk. */
const LINK_CACHE = { size: 30, ms: 10 * 60_000 };
/** Previews are small, so many more of them stay in memory, and for longer. */
const PREVIEW_KEEP_MS = 60 * 60_000;
const PREVIEW_KEEP_BYTES = 40 * 1024 * 1024;
/** A link that gave no picture is asked again only after this, as asking can take seconds. */
const PREVIEW_FAILED_KEEP_MS = 10 * 60_000;

/** Change this when the look changes, so cards and videos made before are made again. */
const DESIGN = 2;
/** Wide enough for a sharp card in a list, even on a 2x screen. */
const SMALL_CARD_WIDTH = 540;

const isLink = (picture: string) => /^https:\/\//i.test(picture);

export interface MediaSettings extends VideoSettings {
  folder: string;
  /** Chrome, for screenshots of websites. Without it, only pictures from links are used. */
  chromePath?: string;
  /** Fetches a picture from its link, with the same protections as reading sources. */
  loadPicture?: (url: string) => Promise<Uint8Array | null>;
}

/**
 * Makes cards and videos when they're first asked for. The file name comes from the
 * content, so a changed card is a new file, and any file can be deleted and made again.
 * Pictures from links are never kept: they're fetched when a card is drawn.
 */
export function createMedia(settings: MediaSettings) {
  const running = new Map<string, Promise<string>>();
  const fetched = new Map<string, { picture: Promise<Buffer | null>; at: number }>();
  const previews = new Map<string, { bytes: Buffer | null; at: number }>();
  const makingPreviews = new Map<string, Promise<Buffer | null>>();
  let previewBytes = 0;
  let lastVideo: Promise<unknown> = Promise.resolve();

  const nameFor = (card: Card, extension: "jpg" | "mp4") => {
    const recipe = JSON.stringify([DESIGN, card, extension, settings.font, extension === "mp4" && settings.seconds]);
    return `${createHash("sha256").update(recipe).digest("hex")}.${extension}`;
  };
  const exists = (path: string) => stat(path).then(() => true, () => false);

  async function ensure(card: Card, extension: "jpg" | "mp4", make: (target: string) => Promise<unknown>) {
    const path = join(settings.folder, nameFor(card, extension));
    if (await exists(path)) return path;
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

  /** A JPEG of a sensible size. Null when it isn't a picture, or is too small to be a screen. */
  async function prepare(bytes: Uint8Array): Promise<Buffer | null> {
    try {
      const image = sharp(bytes, { limitInputPixels: 40_000_000, animated: false });
      const { width = 0, height = 0, format } = await image.metadata();
      if (format === "svg" || width < MIN_PICTURE.width || height < MIN_PICTURE.height) return null;
      return await image.resize({ width: 1600, withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
    } catch {
      return null;
    }
  }

  /** Fetches a linked picture, or gives the one fetched a moment ago. */
  function fromLink(url: string): Promise<Buffer | null> {
    const now = Date.now();
    const kept = fetched.get(url);
    if (kept && now - kept.at < LINK_CACHE.ms) return kept.picture;
    const picture = (settings.loadPicture?.(url) ?? Promise.resolve(null))
      .then((bytes) => (bytes ? prepare(bytes) : null))
      .catch(() => null);
    fetched.set(url, { picture, at: now });
    for (const [key, { at }] of fetched) if (fetched.size > LINK_CACHE.size || now - at >= LINK_CACHE.ms) fetched.delete(key);
    return picture;
  }

  async function makePreview(picture: string, large: boolean): Promise<Buffer | null> {
    const source = await pictureFor({ text: "", name: "", background: "#000000", ink: "#ffffff", accent: "#ffffff", width: 1, height: 1, picture });
    if (!source) return null;
    // Large is for looking closely: the whole picture, not cut to fit.
    const size = large
      ? { width: 1600, height: 1200, fit: "inside" as const, withoutEnlargement: true }
      : { width: 480, height: 300, fit: "cover" as const, position: "top" };
    return sharp(source).resize(size).jpeg({ quality: large ? 85 : 80 }).toBuffer();
  }

  function keepPreview(key: string, bytes: Buffer | null) {
    const old = previews.get(key);
    if (old) {
      previewBytes -= old.bytes?.length ?? 0;
      previews.delete(key);
    }
    previews.set(key, { bytes, at: Date.now() });
    previewBytes += bytes?.length ?? 0;
    // The least recently used go first.
    for (const [oldest, { bytes: dropped }] of previews) {
      if (previewBytes <= PREVIEW_KEEP_BYTES && previews.size <= 2000) break;
      previews.delete(oldest);
      previewBytes -= dropped?.length ?? 0;
    }
  }

  /** What to draw for a card's picture. Null when it's gone: the quote card stands in. */
  async function pictureFor(card: Card): Promise<Buffer | string | null> {
    if (typeof card.picture !== "string") return null;
    if (isLink(card.picture)) return fromLink(card.picture);
    if (!PICTURE_NAME.test(card.picture)) return null;
    const path = join(settings.folder, card.picture);
    return (await exists(path)) ? path : null;
  }

  const withoutPicture = ({ picture: _, pictureLabel: __, ...rest }: Card): Card => rest;

  /** Draws a card or video, fetching its picture only when the file isn't made yet. */
  async function make(card: Card, extension: "jpg" | "mp4", draw: (card: Card, target: string) => Promise<unknown>): Promise<string> {
    const path = join(settings.folder, nameFor(card, extension));
    if (await exists(path)) return path;
    if (!card.picture) return ensure(card, extension, (target) => draw(card, target));
    const picture = await pictureFor(card);
    if (!picture) return make(withoutPicture(card), extension, draw);
    return ensure(card, extension, (target) => draw({ ...card, picture }, target));
  }

  /** The small copy of a card's file, kept beside it and pruned with it. */
  const smallName = (name: string) => name.replace(/\.jpg$/, "-small.jpg");

  /** Keeps a screenshot until the posts that show it are published. */
  async function savePicture(bytes: Uint8Array): Promise<string | null> {
    const jpeg = await prepare(bytes);
    if (!jpeg) return null;
    const name = `pic-${createHash("sha256").update(jpeg).digest("hex")}.jpg`;
    await mkdir(settings.folder, { recursive: true });
    const path = join(settings.folder, name);
    if (!(await exists(path))) {
      const partial = join(settings.folder, `${randomUUID()}.partial`);
      await writeFile(partial, jpeg);
      await rename(partial, path);
    }
    return name;
  }

  const drawCard = (card: Card) => make(card, "jpg", async (drawn, target) => writeFile(target, await renderCard(drawn, settings.font)));

  return {
    card: drawCard,

    /** The card at a size for lists: a tenth of the bytes. Made once from the full card. */
    async smallCard(card: Card) {
      const full = await drawCard(card);
      const path = smallName(full);
      if (await exists(path)) return path;
      let job = running.get(path);
      if (!job) {
        job = (async () => {
          const partial = join(settings.folder, `${randomUUID()}.partial`);
          try {
            await sharp(full).resize({ width: SMALL_CARD_WIDTH, withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toFile(partial);
            await rename(partial, path);
          } finally {
            await rm(partial, { force: true });
          }
          return path;
        })().finally(() => running.delete(path));
        running.set(path, job);
      }
      return job;
    },

    /** One at a time, because each one keeps the processor busy. */
    video: (card: Card) =>
      make(card, "mp4", (drawn, target) => {
        const job = lastVideo.then(() => renderVideo(drawn, target, settings));
        lastVideo = job.catch(() => {});
        return job;
      }),

    /** True when a link leads to a picture big enough to show. Nothing is kept on disk. */
    async canShow(url: string) {
      return isLink(url) && (await fromLink(url)) !== null;
    },

    /**
     * A small preview of a picture for choosing one, from a link or a kept screenshot or upload.
     * Made in memory; nothing is written. Recent ones stay in memory for a while, as people look
     * at the same pictures again. Null when it can't be shown.
     */
    async preview(picture: string, { large = false } = {}): Promise<Buffer | null> {
      const key = `${large ? "large" : "small"}:${picture}`;
      const known = previews.get(key);
      if (known && Date.now() - known.at < (known.bytes ? PREVIEW_KEEP_MS : PREVIEW_FAILED_KEEP_MS)) {
        // Most recently used last, so the oldest go first when memory is full.
        previews.delete(key);
        previews.set(key, known);
        return known.bytes;
      }
      let making = makingPreviews.get(key);
      if (!making) {
        making = makePreview(picture, large).finally(() => makingPreviews.delete(key));
        makingPreviews.set(key, making);
      }
      const bytes = await making;
      keepPreview(key, bytes);
      return bytes;
    },

    /** True while a screenshot is still on disk. */
    async hasPicture(name: string) {
      return PICTURE_NAME.test(name) && exists(join(settings.folder, name));
    },

    savePicture,

    /** Photographs a website and keeps the picture until it's published. Null without Chrome, or when the site can't be shown. */
    async screenshot(url: string, allow: (url: string) => Promise<boolean>) {
      if (!settings.chromePath) return null;
      const shot = await takeScreenshot(url, { chromePath: settings.chromePath, allow });
      if (!shot) return null;
      const file = await savePicture(shot.bytes);
      return file && { file, path: join(settings.folder, file), url: shot.url, title: shot.title };
    },

    /**
     * Deletes every file the given cards don't need: published posts' cards, videos and
     * screenshots, and anything left over. Files made in the last `minAgeMs` stay, as
     * they may be in use right now.
     */
    async prune(keep: Card[], { minAgeMs = 3_600_000, now = Date.now() } = {}) {
      const needed = new Set<string>();
      for (const card of keep) {
        for (const variant of card.picture ? [card, withoutPicture(card)] : [card]) {
          needed.add(nameFor(variant, "jpg"));
          needed.add(smallName(nameFor(variant, "jpg")));
          needed.add(nameFor(variant, "mp4"));
        }
        if (typeof card.picture === "string" && PICTURE_NAME.test(card.picture)) needed.add(card.picture);
      }
      const names = await readdir(settings.folder).catch(() => [] as string[]);
      let removed = 0;
      for (const name of names) {
        if (needed.has(name)) continue;
        const path = join(settings.folder, name);
        const info = await stat(path).catch(() => null);
        if (!info?.isFile() || now - info.mtimeMs < minAgeMs) continue;
        await rm(path, { force: true });
        removed++;
      }
      return removed;
    },
  };
}

export type Media = ReturnType<typeof createMedia>;
