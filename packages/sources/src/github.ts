import { markdownMedia } from "./media.ts";
import { SourceError } from "./errors.ts";
import { checkStatus } from "./safe-fetch.ts";
import { cleanText, markdownToText, oneLine } from "./text.ts";
import type { ReadSource, SourceContext, SourceItem } from "./types.ts";

interface Repo {
  full_name: string;
  private: boolean;
  html_url: string;
  homepage?: string | null;
  default_branch?: string;
  description: string | null;
  topics?: string[];
  pushed_at: string | null;
}
interface Person {
  login: string;
  type: string;
}
interface Release {
  id: number;
  name: string | null;
  tag_name: string;
  body: string | null;
  html_url: string;
  published_at: string | null;
  draft: boolean;
  author: Person | null;
}
interface PullRequest {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  merged_at: string | null;
  user: Person | null;
}
interface Commit {
  sha: string;
  html_url: string;
  commit: { message: string; author: { date: string } | null };
  author: Person | null;
  parents: unknown[];
}

interface Deployment {
  id: number;
}
interface DeploymentStatus {
  state: string;
  environment_url?: string;
}

const MAX_IMAGES = 5;
/** Badges, buttons and icons, not pictures of the project. */
const asWebsite = (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const url = new URL(/^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`);
    // Some people put the repo's own page here, which isn't the project running.
    if (url.hostname === "github.com" || url.hostname.endsWith(".github.com")) return undefined;
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
};

/** The pictures a README shows, as addresses that can be downloaded. Screenshots first. */
export function readmeImages(readme: string, repo: string, branch = "HEAD") {
  return markdownMedia(readme, rawBase(repo, branch))
    .filter((link) => link.kind === "image")
    .slice(0, MAX_IMAGES)
    .map((link) => link.url);
}

const rawBase = (repo: string, branch: string) => `https://raw.githubusercontent.com/${repo}/${branch}/`;

/** Where a project runs: the repo's Website field, or else its latest production deployment, as Vercel reports it. */
async function findWebsite(context: SourceContext, repo: Repo) {
  const homepage = asWebsite(repo.homepage);
  if (homepage) return homepage;
  try {
    const [deployment] = (await get<Deployment[]>(context, `/repos/${repo.full_name}/deployments?environment=Production&per_page=1`)) ?? [];
    if (!deployment) return undefined;
    const statuses = (await get<DeploymentStatus[]>(context, `/repos/${repo.full_name}/deployments/${deployment.id}/statuses?per_page=5`)) ?? [];
    return asWebsite(statuses.find((status) => status.state === "success")?.environment_url);
  } catch (error) {
    // Only a nice extra: a token without permission to see deployments mustn't stop the repo being read.
    if (error instanceof SourceError && error.kind !== "rate_limited") return undefined;
    throw error;
  }
}

/** Accepts a repo link, or just owner/repo. */
export function parseRepo(address: string) {
  const path = address
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "")
    .replace(/[?#].*$/, "");
  const match = /^([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/.*)?$/i.exec(path);
  if (!match || match[2] === "." || match[2] === "..") throw new SourceError("bad_address");
  return `${match[1]}/${match[2]}`;
}

const isBot = (person: Person | null) => person?.type === "Bot" || /\[bot\]$/.test(person?.login ?? "");

/** Monday of the week a date falls in, so a week's commits become one item. */
function weekOf(date: Date) {
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

async function get<T>(context: SourceContext, path: string, raw = false): Promise<T | null> {
  const { settings } = context;
  const response = await context.fetch(`${settings.githubApiUrl}${path}`, {
    signal: context.signal,
    headers: {
      accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
      "x-github-api-version": "2026-03-10",
      ...(settings.githubToken && { authorization: `Bearer ${settings.githubToken}` }),
    },
  });
  if (response.status === 404) return null;
  // An empty repo answers 409 when asked for commits.
  if (response.status === 409) return null;
  const usedUp = response.headers.get("x-ratelimit-remaining") === "0" || response.headers.get("retry-after");
  if (response.status === 403 && usedUp) throw new SourceError("rate_limited");
  checkStatus(response.status);
  return (raw ? response.text : JSON.parse(response.text)) as T;
}

export const readGithub: ReadSource = async (config, context) => {
  const repoPath = parseRepo(config.address);
  const repo = await get<Repo>(context, `/repos/${repoPath}`);
  // The server's token could open its owner's private repos, so only a user's own token may open private ones.
  // The message is the same either way, so it never tells whether someone else's private repo exists.
  if (!repo || (repo.private !== false && !context.allowPrivate)) throw new SourceError("repo_not_found");

  const base = `/repos/${repo.full_name}`;
  const since = new Date(context.now.getTime() - config.maxAgeDays * 86_400_000);
  const author = config.author?.toLowerCase();
  const isWanted = (person: Person | null) =>
    !isBot(person) && (!author || person?.login.toLowerCase() === author);
  const isRecent = (date: string | null) => date !== null && new Date(date) >= since;

  // One at a time, as GitHub asks.
  const commitQuery = new URLSearchParams({ per_page: "100", since: since.toISOString() });
  if (config.author) commitQuery.set("author", config.author);
  const readme = await get<string>(context, `${base}/readme`, true);
  const releases = (await get<Release[]>(context, `${base}/releases?per_page=20`)) ?? [];
  const pulls =
    (await get<PullRequest[]>(context, `${base}/pulls?state=closed&sort=updated&direction=desc&per_page=50`)) ?? [];
  const commits = (await get<Commit[]>(context, `${base}/commits?${commitQuery}`)) ?? [];

  const items: SourceItem[] = [];

  for (const release of releases) {
    if (release.draft || !isRecent(release.published_at) || (author && !isWanted(release.author))) continue;
    items.push({
      externalId: `release:${release.id}`,
      kind: "release",
      title: `${repo.full_name} ${oneLine(release.name || release.tag_name)}`,
      text: markdownToText(release.body ?? ""),
      url: release.html_url,
      media: markdownMedia(release.body ?? "", rawBase(repo.full_name, repo.default_branch ?? "HEAD")),
      publishedAt: new Date(release.published_at!),
    });
  }

  for (const pull of pulls) {
    if (!isRecent(pull.merged_at) || !isWanted(pull.user)) continue;
    items.push({
      externalId: `pull:${pull.number}`,
      kind: "pull_request",
      title: oneLine(pull.title),
      text: markdownToText(pull.body ?? ""),
      url: pull.html_url,
      media: markdownMedia(pull.body ?? "", rawBase(repo.full_name, repo.default_branch ?? "HEAD")),
      publishedAt: new Date(pull.merged_at!),
    });
  }

  const weeks = new Map<string, Commit[]>();
  for (const commit of commits) {
    if (commit.parents.length > 1 || isBot(commit.author) || !commit.commit.author) continue;
    const week = weekOf(new Date(commit.commit.author.date));
    weeks.set(week, [...(weeks.get(week) ?? []), commit]);
  }
  for (const [week, group] of weeks) {
    const newest = group[0]!;
    items.push({
      externalId: `commits:${week}`,
      kind: "commits",
      title: `${group.length} ${group.length === 1 ? "commit" : "commits"} in ${repo.full_name}, week of ${week}`,
      text: cleanText(group.map(({ commit }) => `- ${commit.message.split("\n\n")[0]}`).join("\n")),
      url: newest.html_url,
      publishedAt: new Date(newest.commit.author!.date),
    });
  }

  items.sort((a, b) => Number(b.publishedAt) - Number(a.publishedAt));

  const about = [repo.description, repo.topics?.length ? `Topics: ${repo.topics.join(", ")}` : "", readme ?? ""]
    .filter(Boolean)
    .join("\n\n");
  if (about) {
    // Describes the project itself, so it isn't held to the age limit.
    items.unshift({
      externalId: "readme",
      kind: "readme",
      title: `About ${repo.full_name}`,
      text: markdownToText(about),
      url: repo.html_url,
      media: readme ? markdownMedia(readme, rawBase(repo.full_name, repo.default_branch ?? "HEAD")) : [],
      publishedAt: repo.pushed_at ? new Date(repo.pushed_at) : null,
    });
  }
  if (items.length === 0) throw new SourceError("empty_repo");

  const website = await findWebsite(context, repo);
  const images = readme ? readmeImages(readme, repo.full_name, repo.default_branch) : [];
  return {
    name: repo.full_name,
    address: `https://github.com/${repo.full_name}`,
    items,
    ...(repo.private && { private: true }),
    ...(website && { website }),
    ...(images.length > 0 && { images }),
  };
};
