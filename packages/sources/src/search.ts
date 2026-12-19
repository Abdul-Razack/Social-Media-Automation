import type { SearchPlace, WebSearchService } from "./catalog.ts";
import { htmlToText, oneLine, shorten } from "./text.ts";

export interface SearchResult {
  url: string;
  title: string;
  /** The site's name or address, to show under the title. */
  site: string;
  snippet: string;
  publishedAt: string | null;
  from: SearchPlace;
  /** A GitHub repo is added as a repo source; anything else as a page. */
  kind: "page" | "repo";
}

/** A search that couldn't be done. The message is shown to the user. */
export class SearchError extends Error {
  override name = "SearchError";
  constructor(message: string, readonly reason: "refused" | "busy" | "unavailable" = "unavailable") {
    super(message);
  }
}

export interface SearchContext {
  fetch: typeof fetch;
  signal?: AbortSignal;
  userAgent: string;
  githubApiUrl: string;
  /** The user's own GitHub token, for GitHub's higher limit. */
  githubToken?: string;
  /** The user's own key for a web search service. */
  webKey?: { service: WebSearchService; key: string };
  /** Recent things first, instead of the best match. */
  newest?: boolean;
}

const MAX_RESULTS = 10;
const SNIPPET_LENGTH = 280;

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const clean = (html: unknown, length = SNIPPET_LENGTH) => shorten(oneLine(htmlToText(typeof html === "string" ? html : "")), length);
const isWebLink = (url: unknown): url is string => typeof url === "string" && /^https?:\/\//i.test(url) && URL.canParse(url);
const dateOf = (value: unknown) => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

async function ask(context: SearchContext, url: string, init: RequestInit = {}, service = "The search") {
  let response: Response;
  try {
    response = await context.fetch(url, {
      ...init,
      headers: { "user-agent": context.userAgent, accept: "application/json", ...init.headers },
      signal: context.signal,
      redirect: "error",
    });
  } catch {
    throw new SearchError(`${service} didn't answer. Try again in a minute.`, "unavailable");
  }
  if (response.status === 401 || response.status === 403) {
    throw new SearchError(`${service} didn't accept the key. Save a new one.`, "refused");
  }
  if (response.status === 429) throw new SearchError(`${service} is busy, or this month's free searches are used up. Try again later.`, "busy");
  if (!response.ok) throw new SearchError(`${service} didn't answer as expected. Try again in a minute.`, "unavailable");
  return (await response.json().catch(() => null)) as Record<string, unknown> | null;
}

async function hackerNews(query: string, context: SearchContext): Promise<SearchResult[]> {
  const params = new URLSearchParams({ query, tags: "story", hitsPerPage: String(MAX_RESULTS) });
  const endpoint = context.newest ? "search_by_date" : "search";
  const body = await ask(context, `https://hn.algolia.com/api/v1/${endpoint}?${params}`, {}, "Hacker News");
  const hits = Array.isArray(body?.hits) ? (body.hits as Record<string, unknown>[]) : [];
  return hits
    .filter((hit) => isWebLink(hit.url) && typeof hit.title === "string")
    .map((hit) => ({
      url: hit.url as string,
      title: clean(hit.title, 300),
      site: hostOf(hit.url as string),
      snippet: typeof hit.points === "number" ? `${hit.points} ${hit.points === 1 ? "point" : "points"} on Hacker News` : "",
      publishedAt: dateOf(hit.created_at),
      from: "hackernews" as const,
      kind: "page" as const,
    }));
}

/** dev.to searches by tag, so each word is tried as a tag and the articles that match every word are kept. */
async function devTo(query: string, context: SearchContext): Promise<SearchResult[]> {
  const words = query.toLowerCase().split(/\s+/).map((word) => word.replace(/[^a-z\d]/g, "")).filter(Boolean);
  if (words.length === 0) return [];
  const found = new Map<string, Record<string, unknown>>();
  for (const tag of words.slice(0, 2)) {
    const params = new URLSearchParams({ tag, per_page: "30", top: "365" });
    const body = await ask(context, `https://dev.to/api/articles?${params}`, {}, "dev.to");
    for (const article of Array.isArray(body) ? (body as Record<string, unknown>[]) : []) {
      if (isWebLink(article.url)) found.set(article.url, article);
    }
  }
  return [...found.values()]
    .filter((article) => {
      const haystack = `${article.title} ${article.description} ${(article.tag_list as string[] | undefined)?.join(" ") ?? ""}`.toLowerCase();
      return words.every((word) => haystack.includes(word));
    })
    .sort((a, b) => (context.newest ? String(b.published_timestamp).localeCompare(String(a.published_timestamp)) : 0))
    .slice(0, MAX_RESULTS)
    .map((article) => ({
      url: article.url as string,
      title: clean(article.title, 300),
      site: "dev.to",
      snippet: clean(article.description),
      publishedAt: dateOf(article.published_timestamp),
      from: "devto" as const,
      kind: "page" as const,
    }));
}

async function github(query: string, context: SearchContext): Promise<SearchResult[]> {
  // "Most recently changed" brings up throwaway repos, so recent means the best matches still being worked on.
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const params = new URLSearchParams({ q: context.newest ? `${query} pushed:>${since}` : query, per_page: String(MAX_RESULTS) });
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  if (context.githubToken) headers.authorization = `Bearer ${context.githubToken}`;
  const body = await ask(context, `${context.githubApiUrl}/search/repositories?${params}`, { headers }, "GitHub");
  const repos = Array.isArray(body?.items) ? (body.items as Record<string, unknown>[]) : [];
  return repos
    .filter((repo) => isWebLink(repo.html_url) && typeof repo.full_name === "string" && repo.private !== true)
    .map((repo) => ({
      url: repo.html_url as string,
      title: repo.full_name as string,
      site: "github.com",
      snippet: [clean(repo.description, 220), typeof repo.stargazers_count === "number" ? `${repo.stargazers_count} stars` : ""]
        .filter(Boolean)
        .join(" · "),
      publishedAt: dateOf(repo.pushed_at),
      from: "github" as const,
      kind: "repo" as const,
    }));
}

async function brave(query: string, key: string, context: SearchContext): Promise<SearchResult[]> {
  const params = new URLSearchParams({ q: query, count: String(MAX_RESULTS), ...(context.newest && { freshness: "pm" }) });
  const body = await ask(context, `https://api.search.brave.com/res/v1/web/search?${params}`, {
    headers: { "x-subscription-token": key },
  }, "Brave Search");
  const web = body?.web as { results?: Record<string, unknown>[] } | undefined;
  return (web?.results ?? [])
    .filter((result) => isWebLink(result.url))
    .map((result) => ({
      url: result.url as string,
      title: clean(result.title, 300),
      site: hostOf(result.url as string),
      snippet: clean(result.description),
      publishedAt: dateOf(result.page_age),
      from: "web" as const,
      kind: "page" as const,
    }));
}

async function tavily(query: string, key: string, context: SearchContext): Promise<SearchResult[]> {
  const body = await ask(context, "https://api.tavily.com/search", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ query, max_results: MAX_RESULTS, search_depth: "basic", ...(context.newest && { topic: "news", time_range: "month" }) }),
  }, "Tavily");
  const results = Array.isArray(body?.results) ? (body.results as Record<string, unknown>[]) : [];
  return results
    .filter((result) => isWebLink(result.url))
    .map((result) => ({
      url: result.url as string,
      title: clean(result.title, 300),
      site: hostOf(result.url as string),
      snippet: clean(result.content),
      publishedAt: dateOf(result.published_date),
      from: "web" as const,
      kind: "page" as const,
    }));
}

/** Searches one place. Throws SearchError with a message for the user. */
export async function searchOne(place: SearchPlace, query: string, context: SearchContext): Promise<SearchResult[]> {
  switch (place) {
    case "hackernews":
      return hackerNews(query, context);
    case "devto":
      return devTo(query, context);
    case "github":
      return github(query, context);
    case "web": {
      if (!context.webKey) throw new SearchError("Save a web search key to search the whole web.", "refused");
      const { service, key } = context.webKey;
      return service === "brave" ? brave(query, key, context) : tavily(query, key, context);
    }
  }
}

export interface ImageResult {
  url: string;
  /** What it shows, or the page it's from. */
  title: string;
  /** The page the picture is on, so the user can check where it's from. */
  page: string | null;
}

/** Searches the web for pictures, with the user's own key. Throws SearchError with a message for the user. */
export async function searchImages(query: string, context: SearchContext): Promise<ImageResult[]> {
  if (!context.webKey) throw new SearchError("Save a web search key in Settings to search for pictures.", "refused");
  const { service, key } = context.webKey;
  if (service === "brave") {
    const params = new URLSearchParams({ q: query, count: "20", safesearch: "strict" });
    const body = await ask(context, `https://api.search.brave.com/res/v1/images/search?${params}`, {
      headers: { "x-subscription-token": key },
    }, "Brave Search");
    const results = Array.isArray(body?.results) ? (body.results as Record<string, unknown>[]) : [];
    return results
      .map((result) => ({ properties: result.properties as { url?: unknown } | undefined, result }))
      .filter(({ properties }) => isWebLink(properties?.url))
      .map(({ properties, result }) => ({
        url: properties!.url as string,
        title: clean(result.title, 160),
        page: isWebLink(result.url) ? result.url : null,
      }));
  }
  const body = await ask(context, "https://api.tavily.com/search", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    // Deeper search reads more pages, so there are more pictures to choose the closest from.
    body: JSON.stringify({ query, search_depth: "advanced", max_results: 10, include_images: true, include_image_descriptions: true }),
  }, "Tavily");
  const images = Array.isArray(body?.images) ? (body.images as unknown[]) : [];
  return closestFirst(
    query,
    images
      .map((image) => (typeof image === "string" ? { url: image, description: "" } : (image as { url?: unknown; description?: unknown })))
      .filter((image): image is { url: string; description?: unknown } => isWebLink(image.url))
      .map((image) => ({ url: image.url, title: clean(image.description, 160), page: null })),
  );
}

/**
 * Tavily's pictures come from the pages it found, not from a picture search, so some are
 * off the topic. The ones whose description or address shares the most words go first.
 */
export function closestFirst<T extends { url: string; title: string }>(query: string, images: T[]): T[] {
  const score = (image: T) => sharedWords(query, image).shared;
  return images
    .map((image, index) => ({ image, index, score: score(image) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ image }) => image);
}

/** The query's words, "SmatelSoftware" split into two, and how many of them a picture's description or address has. */
function sharedWords(query: string, { url, title }: { url: string; title: string }) {
  const words = [
    ...new Set(
      query
        .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word.length > 2),
    ),
  ];
  let address = url;
  try {
    address = decodeURIComponent(url);
  } catch {
    // A broken escape in the address: its plain text will do.
  }
  const text = `${title} ${address}`.toLowerCase();
  return { shared: words.filter((word) => text.includes(word)).length, total: words.length };
}

/** True when a picture's description or address has at least half the words searched for. */
export function matchesWords(query: string, image: { url: string; title: string }) {
  const { shared, total } = sharedWords(query, image);
  return total > 0 && shared * 2 >= total;
}
