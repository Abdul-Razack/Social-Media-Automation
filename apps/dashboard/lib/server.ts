import type { PreferenceLimits, Preferences } from "@social/content/preferences";
import type { Format, GatewayId, Privacy } from "@social/platforms/catalog";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

const API_URL = process.env.API_URL ?? "http://127.0.0.1:4000";

export interface User {
  id: string;
  name: string;
  email: string;
  timeZone: string;
  plan: string;
}

export interface Connection {
  id: string;
  provider: string;
  label: string;
  model: string | null;
  secretHint: string;
  status: "untested" | "working" | "failed";
  /** Why the last call failed, in plain words. */
  problem: string | null;
  createdAt: string;
}

export interface Source {
  id: string;
  type: string;
  address: string;
  name: string;
  author?: string;
  mine?: boolean;
  /** A private GitHub repo, read with the user's own token. */
  private?: boolean;
  maxAgeDays: number;
  refreshHours: number;
  active: boolean;
  /** Why the last read failed, in plain words. */
  problem: string | null;
  lastFetchedAt: string | null;
  itemCount: number;
}

export interface Range {
  default: number;
  min: number;
  max: number;
}

export interface SourceLimits {
  maxSources: number;
  maxAgeDays: Range;
  refreshHours: Range;
}

export interface GithubToken {
  /** The GitHub user the token belongs to. */
  login: string;
  /** The token's last 4 characters. */
  hint: string;
  savedAt: string;
}

export interface Item {
  id: string;
  sourceId: string;
  kind: string;
  title: string;
  excerpt: string;
  url: string;
  publishedAt: string | null;
  blocked: boolean;
  usedAt: string | null;
}

export type PostStatus = "draft" | "awaiting_approval" | "approved" | "skipped";

export interface ReviewSettings {
  enabled: boolean;
  weekday: number;
  time: string;
  posts: number;
  email: boolean;
  timeZone: string;
  nextAt: string | null;
}

export interface GatewayStatus {
  id: GatewayId;
  canSignIn: boolean;
  acceptsKey: boolean;
}

export interface SocialAccount {
  id: string;
  platform: string;
  name: string;
  /** Approved posts go here. */
  active: boolean;
  format: Format;
  formats: Format[];
  privacy: Privacy;
}

export interface AccountConnection {
  id: string;
  gateway: string;
  label: string;
  secretHint: string;
  problem: string | null;
  /** When access runs out, for platforms that make people connect again by hand. */
  reconnectBy: string | null;
  accounts: SocialAccount[];
}

export interface PostingSettings {
  weekdays: number[];
  times: string[];
  paused: boolean;
  timeZone: string;
}

export interface PlanPage {
  plan: {
    startedAt: string;
    endsAt: string | null;
    /** Null means until the user stops it. */
    days: number | null;
    mix: { github: number; internet: number };
    remind: boolean;
    problem: string | null;
    sent: number;
  } | null;
  settings: PostingSettings;
  review: { enabled: boolean; nextAt: string | null };
  limits: { days: number; maxDays: number; maxWeekly: number; maxTimes: number };
}

export interface CalendarEntry {
  at: string;
  state: "posted" | "sending" | "problem" | "planned" | "waiting" | "draft" | "empty";
  post: { id: string; title: string | null } | null;
}

/** One post going to one account. */
export interface Target {
  id: string;
  platform: string;
  accountName: string;
  status: "scheduled" | "publishing" | "published" | "failed";
  url: string | null;
  error: string | null;
  nextTryAt: string;
  wasTest: boolean;
}

export interface Post {
  id: string;
  status: PostStatus;
  version: number;
  publishAt: string | null;
  writing: "writing" | "ready" | "failed";
  error: string | null;
  source: { title: string; url: string } | null;
  hooks: string[];
  hook: string;
  body: string;
  cardText: string | null;
  /** Null: no picture of the project. True: shown. False: the user chose the quote card. */
  picture: boolean | null;
  /** In a browser window under the words, or filling the card. */
  pictureStyle: "window" | "full";
  /** Which part of the picture shows when it's cut to fit. */
  pictureFocus: "top" | "center" | "bottom";
  /** Written in the window's address bar. */
  pictureLabel: string | null;
  problems: string[];
  writtenBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Reads from the backend as the signed-in visitor. Returns null when logged out. */
async function read<T>(path: string): Promise<T | null> {
  // Pass on the visitor's address, or everyone would share one rate limit.
  const visitor = (await headers()).get("x-forwarded-for");
  const response = await fetch(`${API_URL}${path}`, {
    headers: {
      cookie: (await cookies()).toString(),
      ...(visitor && { "x-forwarded-for": visitor }),
    },
    cache: "no-store",
  });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`The backend answered ${response.status} for ${path}`);
  return (await response.json()) as T;
}

export const getUser = cache(async () => (await read<{ user: User }>("/api/me"))?.user ?? null);

export async function requireUser() {
  return (await getUser()) ?? redirect("/login");
}

export async function getConnections() {
  const data = await read<{ connections: Connection[] }>("/api/connections");
  return data?.connections ?? redirect("/login");
}

export async function getSources() {
  const data = await read<{ sources: Source[]; limits: SourceLimits }>("/api/sources");
  return data ?? redirect("/login");
}

/** Something a new post could be about: an item from one of the user's sources. */
export interface Topic {
  id: string;
  title: string;
  kind: string;
  url: string;
  sourceId: string;
  sourceName: string;
  publishedAt: string | null;
}

/** What the next posts would be about, in the order they'd be picked. */
export async function getTopics(sourceId?: string) {
  const query = new URLSearchParams({ limit: "60", ...(sourceId && { sourceId }) });
  const data = await read<{ topics: Topic[] }>(`/api/posts/topics?${query}`);
  return data?.topics ?? redirect("/login");
}

export interface SearchKey {
  service: "brave" | "tavily";
  /** The key's last 4 characters. */
  hint: string;
}

export async function getSearchKey() {
  const data = await read<{ key: SearchKey | null }>("/api/search-key");
  return data ? data.key : redirect("/login");
}

export async function getGithubToken() {
  const data = await read<{ token: GithubToken | null }>("/api/github-token");
  return data ? data.token : redirect("/login");
}

export async function getItems(query: { source?: string; page: number }) {
  const search = new URLSearchParams({ page: String(query.page), ...(query.source && { source: query.source }) });
  const data = await read<{ items: Item[]; hasMore: boolean }>(`/api/items?${search}`);
  return data ?? redirect("/login");
}

export async function getPreferences() {
  const data = await read<{ values: Preferences; saved: boolean; limits: PreferenceLimits }>("/api/preferences");
  return data ?? redirect("/login");
}

export async function getReview() {
  const data = await read<{
    settings: ReviewSettings;
    latest: { status: "preparing" | "ready"; problem: string | null } | null;
    /** A running plan decides how many posts are prepared. */
    hasPlan: boolean;
    maxPosts: number;
    telegram: { available: boolean; linkedTo: string | null };
  }>("/api/review");
  return data ?? redirect("/login");
}

export async function getAccounts() {
  const data = await read<{ gateways: GatewayStatus[]; connections: AccountConnection[] }>("/api/accounts");
  return data ?? redirect("/login");
}

export async function getSchedule() {
  const data = await read<{
    settings: PostingSettings;
    maxTimes: number;
    dryRun: boolean;
    accounts: SocialAccount[];
    upcoming: Post[];
    past: { post: Post; targets: Target[] }[];
  }>("/api/schedule");
  return data ?? redirect("/login");
}

export async function getPlan() {
  return (await read<PlanPage>("/api/plan")) ?? redirect("/login");
}

export async function getCalendar(month: string) {
  return (await read<{ entries: CalendarEntry[] }>(`/api/plan/calendar?month=${month}`))?.entries ?? redirect("/login");
}

export async function getPosts({ page = 1, status }: { page?: number; status?: PostStatus } = {}) {
  const query = new URLSearchParams({ page: String(page), ...(status && { status }) });
  const data = await read<{ posts: Post[]; hasMore: boolean; unusedItems: number; maxBatch: number }>(
    `/api/posts?${query}`,
  );
  return data ?? redirect("/login");
}

/** Posts that still need a decision: the weekly review first, then other drafts. Only the first page has the review. */
export async function getOpenPosts(page = 1) {
  const [waiting, drafts] = await Promise.all([
    page === 1 ? getPosts({ status: "awaiting_approval" }) : null,
    getPosts({ page, status: "draft" }),
  ]);
  const posts = [...(waiting?.posts ?? []), ...drafts.posts];
  const more = Boolean(waiting?.hasMore) || drafts.hasMore;
  return {
    posts,
    hasMore: drafts.hasMore,
    /** For a badge, like "12" or "40+". */
    count: posts.length === 0 ? null : `${posts.length}${more ? "+" : ""}`,
    unusedItems: drafts.unusedItems,
    maxBatch: drafts.maxBatch,
  };
}
