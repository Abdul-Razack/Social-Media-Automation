"use client";

import { WEB_SEARCH_SERVICES } from "@social/sources/catalog";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Card, inputStyles, Notice, textLinkStyles } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { SearchKey } from "@/lib/server";

const message = (caught: unknown) => (caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");

/** The user's own key for whole-web search. Only its service and last 4 characters come back. */
export function WebSearchKey({ searchKey }: { searchKey: SearchKey | null }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [service, setService] = useState<SearchKey["service"]>(searchKey?.service ?? "brave");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = WEB_SEARCH_SERVICES.find(({ id }) => id === service)!;

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("PUT", "/api/search-key", { service, key });
      setEditing(false);
      setKey("");
      router.refresh();
    } catch (caught) {
      setError(message(caught));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api("DELETE", "/api/search-key");
      router.refresh();
    } catch (caught) {
      setError(message(caught));
    } finally {
      setBusy(false);
    }
  }

  const serviceName = WEB_SEARCH_SERVICES.find(({ id }) => id === searchKey?.service)?.name;
  return (
    <Card
      id="web-search"
      icon="globe"
      title="Search the whole web"
      description="Optional. Lets the search on the Sources page look through every website, not just tech news, developer blogs and open-source projects."
    >
      {searchKey && !editing ? (
        <div className="grid gap-3 text-sm">
          <p>
            Connected to <span className="font-medium">{serviceName}</span>
            <span className="text-muted"> · key ending in {searchKey.hint}</span>
          </p>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="quiet" onClick={() => setEditing(true)}>
              Replace
            </Button>
            <Button size="sm" variant="danger" onClick={remove} disabled={busy}>
              {busy ? "Removing…" : "Remove"}
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={save} className="grid gap-3 text-sm">
          <div className="grid gap-1.5">
            <span className="font-medium">Service</span>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Service">
              {WEB_SEARCH_SERVICES.map(({ id, name }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={service === id}
                  onClick={() => setService(id)}
                  className={`rounded-full border px-4 py-1.5 font-medium ${service === id ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-ink"}`}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
          <label className="grid gap-1.5">
            <span className="font-medium">Key</span>
            <input
              type="password"
              placeholder="Paste the key"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              maxLength={255}
              required
              className={inputStyles}
            />
          </label>
          <p className="text-xs text-muted">
            <a href={chosen.keyUrl} target="_blank" rel="noreferrer" className={textLinkStyles}>
              Get a free {chosen.name} key
            </a>
            . We try one search with it, then keep it encrypted.
          </p>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex gap-2">
            <Button type="submit" size="sm" icon="key" disabled={busy || key.trim().length < 10}>
              {busy ? "Checking…" : "Save key"}
            </Button>
            {searchKey && (
              <Button size="sm" variant="ghost" onClick={() => (setEditing(false), setError(null))}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}
    </Card>
  );
}
