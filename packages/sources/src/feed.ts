import { parseFeed } from "feedsmith";
import { parseHTML } from "linkedom";
import { SourceError } from "./errors.ts";
import { checkStatus, type SafeResponse } from "./safe-fetch.ts";
import { htmlMedia } from "./media.ts";
import { htmlToText, oneLine, parseDate, webLink, withScheme } from "./text.ts";
import type { ReadSource, SourceItem } from "./types.ts";

interface Entry {
  id?: string;
  title?: string;
  link?: string;
  html?: string;
  date?: unknown;
}

type Loose = Record<string, any>;

/** RSS, Atom, RDF and JSON feeds each name things differently. This makes them alike. */
export function readEntries(content: string): { title?: string; entries: Entry[] } | null {
  let parsed: { format: string; feed: Loose };
  try {
    parsed = parseFeed(content) as typeof parsed;
  } catch {
    return null;
  }
  const { format, feed } = parsed;
  if (format === "atom") {
    return {
      title: textOf(feed.title),
      entries: (feed.entries ?? []).map((entry: Loose) => ({
        id: entry.id,
        title: textOf(entry.title),
        link: (entry.links?.find((l: Loose) => !l.rel || l.rel === "alternate") ?? entry.links?.[0])?.href,
        html: textOf(entry.content) || textOf(entry.summary),
        date: entry.published ?? entry.updated,
      })),
    };
  }
  return {
    title: textOf(feed.title),
    entries: (feed.items ?? []).map((item: Loose) => ({
      id: item.guid?.value ?? item.id,
      title: textOf(item.title),
      link: item.link ?? item.url ?? (item.guid?.isPermaLink !== false ? item.guid?.value : undefined),
      html: textOf(item.content?.encoded) || item.content_html || item.content_text || textOf(item.description) || item.summary,
      date: item.pubDate ?? item.date_published ?? item.dc?.dates?.[0] ?? item.dc?.date,
    })),
  };
}

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : (value as { value?: string } | undefined)?.value;

/** Finds the feed a site announces in its page header. */
function findFeedLink(page: SafeResponse) {
  const { document } = parseHTML(page.text);
  const types = ["application/rss+xml", "application/atom+xml", "application/feed+json"];
  for (const link of document.querySelectorAll('link[rel~="alternate"]')) {
    if (!types.includes(link.getAttribute("type")?.toLowerCase() ?? "")) continue;
    // WordPress also announces a feed of comments, which isn't what people want.
    if (/comments/i.test(`${link.getAttribute("href")} ${link.getAttribute("title")}`)) continue;
    const address = webLink(link.getAttribute("href"), page.url);
    if (address) return address;
  }
  return null;
}

export const readFeed: ReadSource = async (config, context) => {
  let response = await context.fetch(withScheme(config.address), { signal: context.signal });
  checkStatus(response.status);
  let feed = readEntries(response.text);
  if (!feed) {
    const address = findFeedLink(response);
    if (!address) throw new SourceError("no_feed");
    response = await context.fetch(address, { signal: context.signal });
    checkStatus(response.status);
    feed = readEntries(response.text);
    if (!feed) throw new SourceError("no_feed");
  }

  const since = new Date(context.now.getTime() - config.maxAgeDays * 86_400_000);
  const items: SourceItem[] = [];
  for (const entry of feed.entries) {
    const url = webLink(entry.link, response.url);
    if (!url) continue;
    const publishedAt = parseDate(entry.date, context.now);
    if (publishedAt && publishedAt < since) continue;
    const text = htmlToText(entry.html ?? "");
    const title = oneLine(htmlToText(entry.title ?? "")) || oneLine(text).slice(0, 100);
    if (!title) continue;
    items.push({ externalId: entry.id || url, kind: "article", title, text, url, publishedAt, media: htmlMedia(entry.html ?? "", url) });
  }
  items.sort((a, b) => Number(b.publishedAt) - Number(a.publishedAt));

  return {
    name: oneLine(htmlToText(feed.title ?? "")) || new URL(response.url).hostname,
    address: response.url,
    items,
  };
};
