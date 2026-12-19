/**
 * Pictures and videos found in a source, kept only as links. Nothing is downloaded
 * here: a card fetches its picture from the link when it's made.
 */
export interface MediaLink {
  url: string;
  kind: "image" | "video";
  /** What it shows, from the alt text or the link's text. */
  alt?: string;
}

const MAX_MEDIA = 6;

/** Badges, logos and icons are pictures, but not of the project. */
export const NOT_A_SCREENSHOT =
  /\.svg($|\?)|shields\.io|badgen|badge|travis-ci|codecov|coveralls|vercel\.com\/button|deploy-button|herokucdn\.com\/deploy|buymeacoffee|ko-fi|logo|icon|favicon|avatar|gravatar|emoji|spacer|pixel|tracking/i;
const LOOKS_LIKE_A_SCREEN = /screen|shot|demo|preview|ui\b|dashboard|home|page|app/i;
const VIDEO_FILE = /\.(mp4|webm|mov)($|\?)/i;

/** A YouTube video's ID, from any of its link shapes. */
function youtubeId(url: URL) {
  if (url.hostname === "youtu.be") return url.pathname.slice(1).split("/")[0] || null;
  if (!/(^|\.)youtube\.com$/.test(url.hostname)) return null;
  if (url.pathname === "/watch") return url.searchParams.get("v");
  return /^\/(?:embed|shorts|live)\/([\w-]{6,})/.exec(url.pathname)?.[1] ?? null;
}

const isVideoPage = (url: URL) =>
  youtubeId(url) !== null || /(^|\.)loom\.com$/.test(url.hostname) || /(^|\.)vimeo\.com$/.test(url.hostname);

/** GitHub turns an uploaded video into a bare attachment link on its own line. */
const isGithubAttachment = (url: URL) => url.hostname === "github.com" && url.pathname.startsWith("/user-attachments/assets/");

const clean = (alt: string | undefined) => alt?.replace(/\s+/g, " ").trim().slice(0, 200) || undefined;

/**
 * Turns found addresses into usable links: absolute, https only, no badges, each once,
 * screenshots first, then other pictures, then videos.
 */
function collect(found: { src: string; alt?: string; video?: boolean }[], base: string, { fromRepoRoot = false } = {}) {
  const seen = new Set<string>();
  const screens: MediaLink[] = [];
  const others: MediaLink[] = [];
  const videos: MediaLink[] = [];
  for (const { src, alt, video } of found) {
    let url: URL;
    try {
      // In a README, "/docs/a.png" starts at the repo's root, which is the base here. On a web page it starts at the site's root.
      url = new URL(fromRepoRoot ? src.trim().replace(/^\.?\//, "") : src.trim(), base);
    } catch {
      continue;
    }
    // A picture's page on GitHub, rather than the picture itself.
    const blob = /^\/([^/]+\/[^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.pathname);
    if (url.hostname === "github.com" && blob) url = new URL(`https://raw.githubusercontent.com/${blob[1]}/${blob[2]}`);
    if (url.protocol !== "https:" || seen.has(url.href)) continue;
    if (NOT_A_SCREENSHOT.test(url.href) || (alt && NOT_A_SCREENSHOT.test(alt))) continue;
    seen.add(url.href);
    const description = clean(alt);
    if (video || isVideoPage(url) || VIDEO_FILE.test(url.pathname)) {
      videos.push({ url: url.href, kind: "video", ...(description && { alt: description }) });
      // A video's own still is a real picture of the project too.
      const id = youtubeId(url);
      if (id) others.push({ url: `https://img.youtube.com/vi/${id}/maxresdefault.jpg`, kind: "image", alt: description ?? "Video still" });
      continue;
    }
    const link: MediaLink = { url: url.href, kind: "image", ...(description && { alt: description }) };
    (LOOKS_LIKE_A_SCREEN.test(`${alt ?? ""} ${url.pathname}`) ? screens : others).push(link);
  }
  return [...screens, ...others, ...videos].slice(0, MAX_MEDIA);
}

/** Pictures and videos in Markdown, such as a README, a release or a pull request. */
export function markdownMedia(markdown: string, base: string): MediaLink[] {
  const found: { src: string; alt?: string; video?: boolean }[] = [];
  for (const match of markdown.matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    found.push({ alt: match[1], src: match[2]! });
  }
  for (const match of markdown.matchAll(/<(img|video|source)\b[^>]*>/gi)) {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(match[0])?.[1];
    const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(match[0])?.[1];
    if (src) found.push({ src, alt, video: match[1]!.toLowerCase() !== "img" });
  }
  // Links to videos, like [Watch the demo](https://youtu.be/...).
  for (const match of markdown.matchAll(/(?<!!)\[([^\]]*)\]\(\s*(https:\/\/[^)\s]+)\s*\)/g)) {
    const url = URL.canParse(match[2]!) ? new URL(match[2]!) : null;
    if (url && (isVideoPage(url) || VIDEO_FILE.test(url.pathname))) found.push({ alt: match[1], src: match[2]!, video: true });
  }
  // Bare links on a line of their own: GitHub shows uploaded videos this way.
  for (const match of markdown.matchAll(/^\s*(https:\/\/\S+)\s*$/gm)) {
    const url = URL.canParse(match[1]!) ? new URL(match[1]!) : null;
    if (url && (isGithubAttachment(url) || isVideoPage(url) || VIDEO_FILE.test(url.pathname))) found.push({ src: match[1]!, video: true });
  }
  return collect(found, base, { fromRepoRoot: true });
}

/** Pictures and videos in a web page or a feed entry. The page's own share picture comes first. */
export function htmlMedia(html: string, base: string, sharePicture?: string | null): MediaLink[] {
  const found: { src: string; alt?: string; video?: boolean }[] = [];
  if (sharePicture) found.push({ src: sharePicture, alt: "Main picture" });
  for (const match of html.matchAll(/<(img|video|source|iframe)\b[^>]*>/gi)) {
    const tag = match[0];
    const src = /\b(?:data-src|src)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!src || src.startsWith("data:")) continue;
    // Tracking pixels and spacers.
    const width = Number(/\bwidth\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? 0);
    if (width > 0 && width < 50) continue;
    const kind = match[1]!.toLowerCase();
    if (kind === "iframe" && !(URL.canParse(src, base) && isVideoPage(new URL(src, base)))) continue;
    found.push({ src, alt: /\balt\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1], video: kind !== "img" });
  }
  return collect(found, base);
}
