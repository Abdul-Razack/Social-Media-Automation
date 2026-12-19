"use client";

import type { SearchPlace } from "@social/sources/catalog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button, Notice, textLinkStyles } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { SearchKey } from "@/lib/server";

interface Result {
  url: string;
  title: string;
  site: string;
  snippet: string;
  publishedAt: string | null;
  from: SearchPlace;
  kind: "page" | "repo";
}

interface Preview {
  title: string;
  url: string;
  text: string;
  publishedAt: string | null;
}

/** Plain names for where things come from. */
const PLACES: Record<SearchPlace, { name: string; label: string; icon: IconName }> = {
  web: { name: "All websites", label: "Website", icon: "globe" },
  hackernews: { name: "Tech news", label: "Tech news", icon: "bolt" },
  devto: { name: "Developer blogs", label: "Blog post", icon: "pen" },
  github: { name: "Open-source projects", label: "Project", icon: "code" },
};
const ORDER: SearchPlace[] = ["web", "hackernews", "devto", "github"];
const IDEAS = ["AI tools", "Cloud costs", "Web performance", "Startup lessons", "Open-source ERP", "Cybersecurity"];

const message = (caught: unknown) => (caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");

function ago(date: string | null) {
  if (!date) return null;
  const days = Math.floor((Date.now() - new Date(date).getTime()) / 86_400_000);
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  if (days < 365) return `${Math.floor(days / 30)} month${days < 60 ? "" : "s"} ago`;
  return `${Math.floor(days / 365)} year${days < 730 ? "" : "s"} ago`;
}

/** Search for something to post about, look at it, then write about it. */
export function FindContent({ searchKey }: { searchKey: SearchKey | null }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [off, setOff] = useState<SearchPlace[]>([]);
  const [latest, setLatest] = useState(true);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const [problems, setProblems] = useState<{ place: SearchPlace; message: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Result | null>(null);

  // "All websites" is on as soon as a key is saved, so it can't be left off by mistake.
  const available = ORDER.filter((place) => place !== "web" || searchKey);
  const places = available.filter((place) => !off.includes(place));

  async function search(text = query, newest = latest) {
    if (text.trim().length < 2 || places.length === 0) return;
    setSearching(true);
    setError(null);
    try {
      const params = new URLSearchParams({ q: text.trim(), places: places.join(","), newest: newest ? "1" : "0" });
      const found = await api<{ results: Result[]; problems: typeof problems }>("GET", `/api/find?${params}`);
      setResults(found.results);
      setProblems(found.problems);
      setOpen(found.results[0] ?? null);
    } catch (caught) {
      setError(message(caught));
    } finally {
      setSearching(false);
    }
  }

  const submit = (event: FormEvent) => (event.preventDefault(), search());
  // At least one place stays on.
  const toggle = (place: SearchPlace) =>
    setOff((now) => (now.includes(place) ? now.filter((p) => p !== place) : places.length > 1 ? [...now, place] : now));

  return (
    <section
      id="find-content"
      aria-labelledby="find-content-heading"
      className="grid gap-5 rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-7"
    >
      <div className="grid gap-1.5">
        <h2 id="find-content-heading" className="text-xl font-semibold">
          Find something to post about
        </h2>
        <p className="text-sm text-muted">
          Search a topic you care about. Open any result to see it, then let the AI write a post from it.
        </p>
      </div>

      <form onSubmit={submit} className="grid gap-4">
        <div className="flex items-center gap-2 rounded-2xl border border-line bg-subtle/60 p-1.5 pl-4 focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/15">
          <Icon name="search" className="size-5 text-muted" />
          <input
            type="search"
            aria-label="Topic"
            placeholder="What do you want to post about?"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            maxLength={200}
            className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted/70"
          />
          <Button type="submit" disabled={searching || query.trim().length < 2}>
            {searching ? "Searching…" : "Search"}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="mr-1 text-muted">Search in</span>
          {available.map((place) => {
            const on = places.includes(place);
            return (
              <button
                key={place}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(place)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium transition-colors ${
                  on ? "border-accent/40 bg-accent-soft text-accent" : "border-line text-muted hover:text-ink"
                }`}
              >
                <Icon name={on ? "check" : PLACES[place].icon} className="size-3.5" />
                {PLACES[place].name}
              </button>
            );
          })}
          {!searchKey && (
            <Link href="/settings/ai#web-search" className={`ml-1 ${textLinkStyles}`}>
              + All websites
            </Link>
          )}
          <span className="ml-auto inline-flex rounded-full border border-line p-0.5" role="group" aria-label="Order">
            {[true, false].map((value) => (
              <button
                key={String(value)}
                type="button"
                aria-pressed={latest === value}
                onClick={() => {
                  setLatest(value);
                  if (results) search(query, value);
                }}
                className={`rounded-full px-3 py-1 font-medium ${latest === value ? "bg-ink text-surface" : "text-muted hover:text-ink"}`}
              >
                {value ? "Latest" : "Best match"}
              </button>
            ))}
          </span>
        </div>
      </form>

      {!results && !searching && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Try:</span>
          {IDEAS.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => (setQuery(idea), search(idea))}
              className="rounded-full bg-subtle px-3 py-1.5 text-ink hover:bg-accent-soft hover:text-accent"
            >
              {idea}
            </button>
          ))}
        </div>
      )}

      {error && <Notice tone="error">{error}</Notice>}
      {problems.length > 0 && (
        <Notice tone="warning">
          Some places didn&apos;t answer: {problems.map(({ place }) => PLACES[place].name).join(", ")}. The rest are shown below.
        </Notice>
      )}
      {results && results.length === 0 && problems.length === 0 && (
        <p className="rounded-xl bg-subtle px-4 py-6 text-center text-sm text-muted">Nothing found for that. Try fewer or simpler words.</p>
      )}

      {results && results.length > 0 && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="grid content-start gap-2">
            <p className="text-xs font-medium tracking-wide text-muted uppercase">{results.length} results</p>
            <ul className="-mx-1 grid max-h-[40rem] content-start gap-1.5 overflow-y-auto px-1 pb-1" aria-label="Results">
              {results.map((result) => (
                <li key={result.url}>
                  <ResultCard result={result} active={open?.url === result.url} onOpen={() => setOpen(result)} />
                </li>
              ))}
            </ul>
          </div>
          {open && <Viewer key={open.url} result={open} onWrite={() => router.push("/posts")} onSaved={() => router.refresh()} />}
        </div>
      )}
    </section>
  );
}

function ResultCard({ result, active, onOpen }: { result: Result; active: boolean; onOpen: () => void }) {
  const place = PLACES[result.from];
  const when = ago(result.publishedAt);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active}
      className={`flex w-full gap-3 rounded-xl border p-3 text-left transition-colors ${
        active ? "border-accent/50 bg-accent-soft/60" : "border-transparent hover:border-line hover:bg-subtle/60"
      }`}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-subtle text-sm font-semibold text-muted uppercase">
        {result.kind === "repo" ? <Icon name="code" /> : result.site.charAt(0)}
      </span>
      <span className="grid min-w-0 gap-1">
        <span className="line-clamp-2 text-sm leading-snug font-medium">{result.title}</span>
        <span className="truncate text-xs text-muted">
          {result.site}
          {when && ` · ${when}`}
        </span>
        {result.snippet && result.from !== "hackernews" && <span className="line-clamp-2 text-xs text-muted">{result.snippet}</span>}
        <span className="inline-flex items-center gap-1 text-xs text-muted">
          <Icon name={place.icon} className="size-3" />
          {place.label}
        </span>
      </span>
    </button>
  );
}

/** Shows a result as it looks, or just its words, with what to do next. */
function Viewer({ result, onWrite, onSaved }: { result: Result; onWrite: () => void; onSaved: () => void }) {
  const [view, setView] = useState<"look" | "read">("look");
  const [shot, setShot] = useState<"loading" | "shown" | "failed">("loading");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [working, setWorking] = useState<"save" | "write" | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const params = new URLSearchParams({ url: result.url, kind: result.kind });

  async function read() {
    setView("read");
    if (preview || reading) return;
    setReading(true);
    try {
      setPreview((await api<{ preview: Preview }>("GET", `/api/find/preview?${params}`)).preview);
    } catch (caught) {
      setPreviewError(message(caught));
    } finally {
      setReading(false);
    }
  }

  async function use(write: boolean) {
    setWorking(write ? "write" : "save");
    setNotice(null);
    try {
      const { source } = await api<{ source: { id: string; existed?: boolean } }>("POST", "/api/find/use", {
        url: result.url,
        kind: result.kind,
      });
      onSaved();
      if (write) {
        await api("POST", "/api/posts", { count: 1, sourceId: source.id });
        onWrite();
        return;
      }
      setNotice({ tone: "success", text: source.existed ? "You've already saved this one." : "Saved. You'll find it in your sources below." });
    } catch (caught) {
      setNotice({ tone: "error", text: message(caught) });
    } finally {
      setWorking(null);
    }
  }

  return (
    <div className="grid min-w-0 content-start gap-4 lg:sticky lg:top-4">
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-lift">
        <div className="flex items-center gap-3 bg-subtle px-4 py-2.5">
          <span className="flex shrink-0 gap-1.5" aria-hidden>
            <span className="size-3 rounded-full bg-[#ff5f57]" />
            <span className="size-3 rounded-full bg-[#febc2e]" />
            <span className="size-3 rounded-full bg-[#28c840]" />
          </span>
          <span className="min-w-0 flex-1 truncate rounded-full bg-surface px-4 py-1 text-center text-xs text-muted" title={result.url}>
            {result.site}
          </span>
          <a href={result.url} target="_blank" rel="noreferrer" className="shrink-0 text-muted hover:text-ink" title="Open the real page">
            <Icon name="external" className="size-4" />
            <span className="sr-only">Open the real page</span>
          </a>
        </div>
        <div className="h-[26rem] overflow-y-auto">
          {view === "look" && (
            <>
              {shot === "loading" && (
                <div className="grid h-full place-content-center justify-items-center gap-3 text-sm text-muted">
                  <span className="size-6 animate-spin rounded-full border-2 border-line border-t-accent" />
                  Opening the page…
                </div>
              )}
              {shot === "failed" && (
                <div className="grid h-full place-content-center justify-items-center gap-3 p-6 text-center text-sm text-muted">
                  <p>We couldn&apos;t show how this page looks.</p>
                  <Button size="sm" variant="quiet" icon="text" onClick={read}>
                    Read it instead
                  </Button>
                </div>
              )}
              <img
                src={`/api/find/screenshot?${params}`}
                alt={`How ${result.site} looks`}
                onLoad={() => setShot("shown")}
                onError={() => setShot("failed")}
                className={shot === "shown" ? "block w-full" : "hidden"}
              />
            </>
          )}
          {view === "read" && (
            <article className="grid content-start gap-3 px-6 py-5">
              {reading && <p className="text-sm text-muted">Getting the text…</p>}
              {previewError && <Notice tone="error">{previewError}</Notice>}
              {preview && (
                <>
                  <h3 className="text-lg leading-snug font-semibold">{preview.title}</h3>
                  {ago(preview.publishedAt) && <p className="text-xs text-muted">{ago(preview.publishedAt)}</p>}
                  <p className="text-sm leading-relaxed whitespace-pre-line text-ink/90">{preview.text}</p>
                </>
              )}
            </article>
          )}
        </div>
        <div className="flex border-t border-line text-sm">
          {(["look", "read"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={view === tab}
              onClick={() => (tab === "look" ? setView("look") : read())}
              className={`flex flex-1 items-center justify-center gap-2 py-2.5 font-medium ${
                view === tab ? "bg-accent-soft/60 text-accent" : "text-muted hover:bg-subtle hover:text-ink"
              }`}
            >
              <Icon name={tab === "look" ? "image" : "text"} className="size-4" />
              {tab === "look" ? "How it looks" : "Just the text"}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-1">
        <h3 className="line-clamp-2 font-semibold">{result.title}</h3>
        <p className="text-sm text-muted">Like this one? The AI reads it and writes a post in your style. You check it before anything goes out.</p>
      </div>
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button icon="sparkles" onClick={() => use(true)} disabled={working !== null}>
          {working === "write" ? "Starting…" : "Write a post about this"}
        </Button>
        <Button variant="quiet" icon="bookmark" onClick={() => use(false)} disabled={working !== null}>
          {working === "save" ? "Saving…" : "Save for later"}
        </Button>
      </div>
    </div>
  );
}
