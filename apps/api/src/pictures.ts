import { lookup } from "node:dns/promises";
import type { Media } from "@social/media";
import { isPublicAddress } from "@social/sources";

/** What a repo offers for a post's picture, as saved with its source. */
export interface PictureHints {
  website?: string;
  /** The repo's README pictures. */
  images?: string[];
  /** For the frame's address bar when there's no website, like github.com/owner/repo. */
  label?: string;
  /** The item's own pictures and videos, such as a pull request's screenshots. */
  media?: { url: string; kind: "image" | "video"; alt?: string }[];
  private?: boolean;
}

export interface FoundPicture {
  /** A file in the media folder. */
  picture: string;
  /** For the frame's address bar. */
  pictureLabel?: string;
  /** Only when the user chose it; a found picture is shown in a window. */
  pictureStyle?: "window" | "full";
  pictureFocus?: "top" | "center" | "bottom";
}

const SCREENSHOT_KEEP_MS = 12 * 3_600_000;
/** Sites that answer with their own login page instead of the project. */
const LOGIN_WALLS = ["vercel.com", "netlify.com", "accounts.google.com", "github.com"];

/** The browser may only load public websites, for the page and for everything on it. */
export function createBrowserGuard(options: { blockedHosts: string[]; allowPrivateNetwork?: boolean }) {
  return async function allow(address: string) {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return false;
    }
    if (url.protocol === "data:" || url.protocol === "blob:") return true;
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (options.blockedHosts.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) return false;
    if (options.allowPrivateNetwork) return true;
    const addresses = await lookup(host, { all: true }).catch(() => []);
    return addresses.length > 0 && addresses.every(({ address }) => isPublicAddress(address));
  };
}

/** Sites that answer with their own login page instead of the project. */
export const isLoginWall = (landed: string, asked: string) => {
  const host = new URL(landed).hostname;
  return host !== new URL(asked).hostname && LOGIN_WALLS.some((wall) => host === wall || host.endsWith(`.${wall}`));
};

/**
 * Finds a real picture of a project for a post: a screenshot of where it runs,
 * or else a picture from its README. Null when there's none; the post then
 * keeps the quote card.
 */
export function createPictureFinder(options: {
  media: Pick<Media, "screenshot" | "canShow" | "hasPicture">;
  blockedHosts: string[];
  /** Tests only. */
  allowPrivateNetwork?: boolean;
}) {
  const screenshots = new Map<string, { found: FoundPicture | null; at: number }>();
  const allow = createBrowserGuard(options);

  /** A screenshot is kept only until its posts are published, so a remembered one may be gone. */
  async function screenshot(website: string): Promise<FoundPicture | null> {
    const kept = screenshots.get(website);
    if (kept && Date.now() - kept.at < SCREENSHOT_KEEP_MS && (!kept.found || (await options.media.hasPicture(kept.found.picture)))) {
      return kept.found;
    }
    const shot = await options.media.screenshot(website, allow).catch(() => null);
    const found = shot && !isLoginWall(shot.url, website) ? { picture: shot.file, pictureLabel: new URL(website).hostname } : null;
    screenshots.set(website, { found, at: Date.now() });
    return found;
  }

  /** The first link that leads to a picture big enough to show. Nothing is downloaded to keep. */
  async function firstShowable(links: string[], label: string | undefined): Promise<FoundPicture | null> {
    for (const url of links) {
      if (await options.media.canShow(url).catch(() => false)) return { picture: url, ...(label && { pictureLabel: label }) };
    }
    return null;
  }

  return {
    /**
     * The item's own pictures first (a pull request's screenshot, an article's main picture),
     * then a screenshot of where the project runs, then the README's pictures.
     * A private repo's links only open with the user's token, so it gets only the screenshot.
     */
    async find(_userId: string, hints: PictureHints): Promise<FoundPicture | null> {
      const label = hints.website ? new URL(hints.website).hostname : hints.label;
      const own = hints.private ? [] : (hints.media ?? []).filter(({ kind }) => kind === "image").map(({ url }) => url);
      return (
        (await firstShowable(own.slice(0, 4), label)) ??
        (hints.website ? await screenshot(hints.website) : null) ??
        (hints.private ? null : await firstShowable((hints.images ?? []).filter((url) => !own.includes(url)).slice(0, 4), label))
      );
    },
  };
}

export type PictureFinder = ReturnType<typeof createPictureFinder>;
