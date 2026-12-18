"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Field, Notice, textLinkStyles } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api, ApiError } from "@/lib/api";
import type { GithubToken } from "@/lib/server";
import { GithubRepos } from "./github-repos";

const CREATE_URL = "https://github.com/settings/personal-access-tokens/new";

/** Lets a user paste their own GitHub token. Only its owner's name and last 4 characters come back. */
export function GithubTokenCard({ token, added }: { token: GithubToken | null; added: string[] }) {
  const router = useRouter();
  const [replacing, setReplacing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    setSaved(false);
    await api("PUT", "/api/github-token", { token: form.get("token") });
    setReplacing(false);
    setSaved(true);
    router.refresh();
  });

  async function remove() {
    setRemoving(true);
    setRemoveError(null);
    setSaved(false);
    try {
      await api("DELETE", "/api/github-token");
      router.refresh();
    } catch (caught) {
      setRemoveError(caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");
    } finally {
      setRemoving(false);
    }
  }

  const showForm = !token || replacing;

  return (
    <Card
      id="github-token"
      icon="key"
      title="GitHub token"
      description="Optional. Lets you pick your repos from a list, read private ones, and check them more often."
    >
      {token && !replacing && (
        <div className="grid gap-3">
          <p className="text-sm">
            Connected as <span className="font-medium">{token.login}</span>
            <span className="text-muted"> · key ending in {token.hint}</span>
          </p>
          {saved && <Notice tone="success">Your token works and is saved.</Notice>}
          {removeError && <Notice tone="error">{removeError}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="quiet" onClick={() => (setReplacing(true), setSaved(false))}>
              Replace
            </Button>
            <Button size="sm" variant="danger" onClick={remove} disabled={removing}>
              {removing ? "Removing…" : "Remove"}
            </Button>
          </div>
          <GithubRepos added={added} />
        </div>
      )}
      {showForm && (
        <form method="post" onSubmit={onSubmit} onChange={clearError} className="grid gap-4">
          <Field
            id="token"
            label="Token"
            type="password"
            placeholder="github_pat_…"
            maxLength={255}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            hint="It's checked with GitHub, then stored encrypted. Only its last 4 characters are shown again."
          />
          <p className="text-sm text-muted">
            <a href={CREATE_URL} target="_blank" rel="noreferrer" className={textLinkStyles}>
              Create one on GitHub
            </a>
            . Give it read-only access to Contents, Metadata and Pull requests. Private repos are read only with your own token, and their posts never link to them.
          </p>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" icon="key" disabled={busy}>
              {busy ? "Checking…" : "Save token"}
            </Button>
            {replacing && (
              <Button variant="ghost" onClick={() => (setReplacing(false), clearError())}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}
    </Card>
  );
}
