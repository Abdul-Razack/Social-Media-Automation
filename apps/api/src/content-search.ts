import { matchesWords, SearchError, searchImages, searchOne, SourceError, type ImageResult, type ReadAnySource, type SearchResult } from "@social/sources";
import type { SearchPlace, WebSearchService } from "@social/sources/catalog";
import { SearchKeyError, type SearchKeyStore } from "./search-keys.ts";

const PREVIEW_LENGTH = 6000;
/** A careful picture search takes several seconds, so going back to one shouldn't. */
const IMAGES_KEEP_MS = 30 * 60 * 1000;
const IMAGES_KEEP_MOST = 200;

/**
 * Searches for things to post about, in the places the user picks, and shows
 * a readable copy of a result before it's added as a source.
 */
export function createContentSearch(options: {
  fetch?: typeof fetch;
  userAgent: string;
  githubApiUrl: string;
  githubToken?: (userId: string) => Promise<string | undefined>;
  keys: Pick<SearchKeyStore, "get">;
  read: ReadAnySource;
  timeoutMs: number;
}) {
  const context = (signal: AbortSignal) => ({
    fetch: options.fetch ?? fetch,
    userAgent: options.userAgent,
    githubApiUrl: options.githubApiUrl,
    signal,
  });

  const foundImages = new Map<string, { images: Array<ImageResult & { matches: boolean }>; at: number }>();
  return {
    async search(userId: string, { query, places, newest }: { query: string; places: SearchPlace[]; newest: boolean }) {
      const [githubToken, webKey] = await Promise.all([
        places.includes("github") ? options.githubToken?.(userId) : undefined,
        places.includes("web") ? options.keys.get(userId) : undefined,
      ]);
      const problems: { place: SearchPlace; message: string }[] = [];
      const found = await Promise.all(
        places.map((place) =>
          searchOne(place, query, { ...context(AbortSignal.timeout(options.timeoutMs)), githubToken, webKey, newest }).catch((error) => {
            if (!(error instanceof SearchError)) throw error;
            problems.push({ place, message: error.message });
            return [] as SearchResult[];
          }),
        ),
      );
      // One from each place in turn, so no place crowds out the others. The same link is shown once.
      const seen = new Set<string>();
      const results: SearchResult[] = [];
      for (let index = 0; index < Math.max(0, ...found.map((list) => list.length)); index++) {
        for (const list of found) {
          const result = list[index];
          if (result && !seen.has(result.url)) results.push((seen.add(result.url), result));
        }
      }
      return { results, problems };
    },

    /** A readable copy of a page, or a repo's README. Throws SourceError when it can't be read. */
    async preview(userId: string, { url, kind }: { url: string; kind: "page" | "repo" }) {
      const result = await options.read(
        kind === "repo" ? "github" : "page",
        { address: url, maxAgeDays: 3650 },
        {
          signal: AbortSignal.timeout(options.timeoutMs),
          githubToken: kind === "repo" ? await options.githubToken?.(userId) : undefined,
        },
      );
      const item = kind === "repo" ? (result.items.find(({ kind: itemKind }) => itemKind === "readme") ?? result.items[0]) : result.items[0];
      if (!item) throw new SourceError("no_article");
      return {
        title: kind === "repo" ? result.name : item.title,
        url: result.address,
        text: item.text.length > PREVIEW_LENGTH ? `${item.text.slice(0, PREVIEW_LENGTH).trimEnd()}…` : item.text,
        publishedAt: item.publishedAt,
      };
    },

    /** Pictures from the web for a post, with the user's own key. */
    async images(userId: string, query: string) {
      const key = `${userId}:${query.trim().toLowerCase().replace(/\s+/g, " ")}`;
      const known = foundImages.get(key);
      if (known && Date.now() - known.at < IMAGES_KEEP_MS) return { images: known.images, problem: null };
      const webKey = await options.keys.get(userId);
      try {
        const found = await searchImages(query, { ...context(AbortSignal.timeout(options.timeoutMs)), webKey });
        // Says which ones are really of what was searched for, so the page can say when none are.
        const images = found.map((image) => ({ ...image, matches: matchesWords(query, image) }));
        if (foundImages.size >= IMAGES_KEEP_MOST) foundImages.delete(foundImages.keys().next().value!);
        foundImages.set(key, { images, at: Date.now() });
        return { images, problem: null };
      } catch (error) {
        if (!(error instanceof SearchError)) throw error;
        return { images: [], problem: error.message };
      }
    },

    /** Tries a key with one search before it's saved. */
    async checkKey(service: WebSearchService, key: string) {
      try {
        await searchOne("web", "software", { ...context(AbortSignal.timeout(options.timeoutMs)), webKey: { service, key } });
      } catch (error) {
        if (!(error instanceof SearchError)) throw error;
        throw new SearchKeyError(error.message, error.reason === "refused" ? 400 : 503);
      }
    },
  };
}

export type ContentSearch = ReturnType<typeof createContentSearch>;
