import type { SourceType } from "./catalog.ts";
import { readFeed } from "./feed.ts";
import { readGithub } from "./github.ts";
import { readPage } from "./page.ts";
import type { SafeFetch } from "./safe-fetch.ts";
import { shorten } from "./text.ts";
import type { ReadSource, SourceConfig, SourceResult, SourceSettings } from "./types.ts";

export * from "./catalog.ts";
export * from "./errors.ts";
export { createSafeFetch, type SafeFetch, type SafeFetchSettings } from "./safe-fetch.ts";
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
        .map((item) => ({
          ...item,
          externalId: item.externalId.slice(0, 500),
          title: shorten(item.title, MAX_TITLE_LENGTH),
          text: shorten(item.text, options.settings.maxTextLength),
        })),
    };
  };
}

export type ReadAnySource = ReturnType<typeof createSourceReader>;
