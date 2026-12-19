import type { MediaLink } from "./media.ts";
import type { SafeFetch } from "./safe-fetch.ts";

export type ItemKind = "release" | "pull_request" | "commits" | "readme" | "article";

export interface SourceItem {
  /** Stays the same each time the source is read, so nothing is saved twice. */
  externalId: string;
  kind: ItemKind;
  title: string;
  text: string;
  url: string;
  publishedAt: Date | null;
  /** Pictures and videos it shows, as links only. */
  media?: MediaLink[];
  /** A short version for the AI, when the text is long. Made by the reader. */
  brief?: string;
}

export interface SourceConfig {
  address: string;
  /** GitHub only: keep just this person's work. */
  author?: string;
  /** Leave out anything older than this. */
  maxAgeDays: number;
}

export interface SourceSettings {
  maxItems: number;
  maxTextLength: number;
  userAgent: string;
  githubApiUrl: string;
  /** Optional. Raises GitHub's limit from 60 to 5,000 requests an hour. */
  githubToken?: string;
}

export interface SourceContext {
  fetch: SafeFetch;
  settings: SourceSettings;
  signal?: AbortSignal;
  now: Date;
  /** True only with the user's own GitHub token: it can open no repo they couldn't open themselves. */
  allowPrivate?: boolean;
}

export interface SourceResult {
  /** A name to show, taken from the source itself. */
  name: string;
  /** The address to read next time, for example the feed found on a site. */
  address: string;
  items: SourceItem[];
  /** A private GitHub repo. Its posts carry no link, as readers couldn't open it. */
  private?: boolean;
  /** GitHub only: where the project runs, for a screenshot. */
  website?: string;
  /** GitHub only: pictures from the README, most likely screenshots first. */
  images?: string[];
}

/** A new kind of source is one function like this, plus a line in index.ts. */
export type ReadSource = (config: SourceConfig, context: SourceContext) => Promise<SourceResult>;
