import { parseHTML } from "linkedom";

/** Plain text from HTML, with paragraph breaks kept. */
export function htmlToText(html: string) {
  if (!html) return "";
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  for (const element of document.querySelectorAll("script, style, noscript, iframe, template")) {
    element.remove();
  }
  for (const element of document.querySelectorAll("br, p, div, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr")) {
    element.after("\n");
  }
  return cleanText(document.body.textContent ?? "");
}

export function cleanText(text: string) {
  return text
    // Postgres can't store the NUL character.
    .replaceAll("\u0000", "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const HTML_TAGS =
  "a|b|br|center|code|dd|details|div|dl|dt|em|font|h[1-6]|hr|i|img|kbd|li|ol|p|picture|pre|source|span|strong|sub|summary|sup|svg|table|tbody|td|th|thead|tr|u|ul|video";
const htmlTag = new RegExp(`</?(?:${HTML_TAGS})(?:\\s[^<>]*)?/?>`, "gi");

/** Markdown from GitHub, without comments, images, badges and layout tags. Code such as List<String> stays. */
export const markdownToText = (markdown: string) =>
  cleanText(
    markdown
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g, "")
      // A linked badge leaves an empty link behind.
      .replace(/\[\s*\](?:\([^)]*\)|\[[^\]]*\])/g, "")
      .replace(htmlTag, ""),
  );

export const oneLine = (text: string) => cleanText(text).replace(/\s+/g, " ");

/** Cuts long text at a word, without splitting an emoji in half. */
export function shorten(text: string, max: number) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
  return `${cut.replace(/\s+\S*$/, "") || cut}…`;
}

/** People often paste a link without https:// in front. */
export const withScheme = (address: string) =>
  address.includes("://") ? address.trim() : `https://${address.trim()}`;

/** Only normal web links. Feeds can contain things like javascript: links. */
export function webLink(link: string | undefined | null, base?: string) {
  if (!link) return null;
  try {
    const url = new URL(link, base);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function parseDate(value: unknown, now: Date) {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  // Some feeds carry a wrong date in the future.
  return date > now ? now : date;
}
