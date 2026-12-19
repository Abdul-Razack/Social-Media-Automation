import type { SourceType } from "./catalog.ts";
import { readFeed } from "./feed.ts";
import { readGithub } from "./github.ts";
import { readPage } from "./page.ts";
import type { SafeFetch } from "./safe-fetch.ts";
import { makeBrief } from "./brief.ts";
import { shorten } from "./text.ts";
import type { ReadSource, SourceConfig, SourceResult, SourceSettings } from "./types.ts";

export * from "./catalog.ts";
export * from "./errors.ts";
export { createSafeFetch, isPublicAddress, type SafeFetch, type SafeFetchSettings } from "./safe-fetch.ts";
export { readmeImages } from "./github.ts";
export { BRIEF_LENGTH, makeBrief } from "./brief.ts";
export { htmlMedia, markdownMedia, type MediaLink } from "./media.ts";
export { closestFirst, matchesWords, searchImages, searchOne, SearchError, type ImageResult, type SearchContext, type SearchResult } from "./search.ts";
export type { ItemKind, SourceConfig, SourceItem, SourceResult, SourceSettings } from "./types.ts";

const readers: Record<SourceType, ReadSource> = {
  github: readGithub,
  feed: readFeed,
  page: readPage,
};

const MAX_TITLE_LENGTH = 300;

export function createSourceReader(options: { fetch: SafeFetch; settings: SourceSettings }) {
  return async (
    type: SourceType,
    config: SourceConfig,
    {
      signal,
      now = new Date(),
      githubToken,
    }: {
      signal?: AbortSignal;
      now?: Date;
      /** The user's own GitHub token, used instead of the server's. */
      githubToken?: string;
    } = {},
  ): Promise<SourceResult> => {
    const settings = githubToken ? { ...options.settings, githubToken } : options.settings;
    const result = await readers[type](config, {
      fetch: options.fetch, settings, signal, now, allowPrivate: Boolean(githubToken),
    });
    const seen = new Set<string>();
    return {
      ...result,
      name: shorten(result.name, 120),
      items: result.items
        .filter(({ externalId }) => !seen.has(externalId) && seen.add(externalId))
        .slice(0, options.settings.maxItems)
        .map((item) => {
          const text = shorten(item.text, options.settings.maxTextLength);
          // A private repo's pictures only open with the user's token, which a card being made doesn't have.
          const media = result.private ? [] : (item.media ?? []);
          const brief = makeBrief(text, media);
          return {
            ...item,
            externalId: item.externalId.slice(0, 500),
            title: shorten(item.title, MAX_TITLE_LENGTH),
            text,
            media,
            ...(brief && { brief }),
          };
        }),
    };
  };
}

export type ReadAnySource = ReturnType<typeof createSourceReader>;
