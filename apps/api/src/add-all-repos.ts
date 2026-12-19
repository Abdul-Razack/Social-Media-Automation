import { SourceError } from "@social/sources";
import type { GithubTokenStore } from "./github-tokens.ts";
import { SourceRequestError, type SourceStore } from "./sources.ts";

/** Few at a time, so GitHub's limits aren't hit all at once. */
const AT_ONCE = 3;

export interface AddAllResult {
  added: string[];
  skipped: { name: string; reason: string }[];
  /** Repos left out because the source limit was reached. */
  noRoom: string[];
}

const repoKey = (address: string) =>
  address.replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/\.git$|\/$/g, "").toLowerCase();

/**
 * Adds every repo the user's token can open as a source, newest first.
 * Forks, archived and empty repos are left out, as are ones already added.
 * Null when there is no token.
 */
export async function addAllRepos(
  { tokens, sources }: { tokens: Pick<GithubTokenStore, "repos">; sources: Pick<SourceStore, "list" | "add"> },
  userId: string,
): Promise<AddAllResult | null> {
  const [repos, existing] = await Promise.all([tokens.repos(userId), sources.list(userId)]);
  if (!repos) return null;
  const known = new Set(existing.filter((source) => source.type === "github").map((source) => repoKey(source.address)));

  const result: AddAllResult = { added: [], skipped: [], noRoom: [] };
  const queue = repos.filter((repo) => {
    if (known.has(repo.name.toLowerCase())) return false;
    const reason = repo.fork ? "It's a fork." : repo.archived ? "It's archived." : repo.empty ? "It has nothing in it yet." : null;
    if (reason) result.skipped.push({ name: repo.name, reason });
    return !reason;
  });

  let full = false;
  async function next(): Promise<void> {
    const repo = queue.shift();
    if (!repo) return;
    if (full) {
      result.noRoom.push(repo.name);
      return next();
    }
    try {
      await sources.add(userId, { type: "github", address: `https://github.com/${repo.name}`, ...(repo.mine && { mine: true }) });
      result.added.push(repo.name);
    } catch (error) {
      if (error instanceof SourceRequestError && error.statusCode === 409 && /up to \d+ sources/.test(error.message)) {
        full = true;
        result.noRoom.push(repo.name);
      } else if (error instanceof SourceError || error instanceof SourceRequestError) {
        result.skipped.push({ name: repo.name, reason: error.message });
      } else {
        throw error;
      }
    }
    return next();
  }
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  return result;
}
