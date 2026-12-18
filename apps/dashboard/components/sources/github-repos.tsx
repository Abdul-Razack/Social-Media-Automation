"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/icons";
import { Badge, Button, inputStyles, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

interface Repo {
  name: string;
  private: boolean;
  description: string | null;
  pushedAt: string | null;
  /** Made by the token's owner, so posts may say "I". */
  mine: boolean;
}

const message = (caught: unknown) => (caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");

/** The repos the saved token can open, each one click away from being a source. */
export function GithubRepos({ added }: { added: string[] }) {
  const router = useRouter();
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const known = new Set(added.map((name) => name.toLowerCase()));

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setRepos((await api<{ repos: Repo[] }>("GET", "/api/github-token/repos")).repos);
    } catch (caught) {
      setError(message(caught));
    } finally {
      setLoading(false);
    }
  }

  async function add(repo: Repo) {
    setAdding(repo.name);
    setError(null);
    try {
      await api("POST", "/api/sources", { type: "github", address: repo.name, ...(repo.mine && { mine: true }) });
      router.refresh();
    } catch (caught) {
      setError(`${repo.name}: ${message(caught)}`);
    } finally {
      setAdding(null);
    }
  }

  if (!repos) {
    return (
      <div className="grid gap-3 border-t border-line pt-4">
        <p className="text-sm text-muted">Pick repos to post about, instead of pasting their links.</p>
        {error && <Notice tone="error">{error}</Notice>}
        <div>
          <Button size="sm" variant="quiet" icon="code" onClick={load} disabled={loading}>
            {loading ? "Asking GitHub…" : "Show my repos"}
          </Button>
        </div>
      </div>
    );
  }

  const shown = repos.filter((repo) => repo.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <div className="grid gap-3 border-t border-line pt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Your repos</h3>
        <span className="text-xs text-muted">{repos.length} found</span>
      </div>
      {repos.length > 6 && (
        <input
          type="search"
          aria-label="Find a repo"
          placeholder="Find a repo"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className={inputStyles}
        />
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {repos.length === 0 ? (
        <p className="text-sm text-muted">This token can't open any repos. On GitHub, give it access to the ones you want.</p>
      ) : (
        <ul className="-mx-2 grid max-h-96 overflow-y-auto">
          {shown.map((repo) => {
            const isAdded = known.has(repo.name.toLowerCase());
            return (
              <li key={repo.name} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-subtle">
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{repo.name}</span>
                    {repo.private && <Badge>Private</Badge>}
                  </span>
                  {repo.description && <span className="truncate text-xs text-muted">{repo.description}</span>}
                </div>
                {isAdded ? (
                  <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-success">
                    <Icon name="check" className="size-3.5" /> Added
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="quiet"
                    icon="plus"
                    className="shrink-0"
                    onClick={() => add(repo)}
                    disabled={adding !== null}
                  >
                    {adding === repo.name ? "Adding…" : "Add"}
                  </Button>
                )}
              </li>
            );
          })}
          {shown.length === 0 && <li className="px-2 py-2 text-sm text-muted">No repo matches that.</li>}
        </ul>
      )}
    </div>
  );
}
