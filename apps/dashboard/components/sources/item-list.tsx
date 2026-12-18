"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/icons";
import { actionStyles, Badge, ButtonLink, inputStyles, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { Item, Source } from "@/lib/server";


const pageLink = (source: string | undefined, page: number) => {
  const query = new URLSearchParams({ ...(source && { source }), ...(page > 1 && { page: String(page) }) });
  return query.size > 0 ? `/sources?${query}` : "/sources";
};

export function ItemList({
  items,
  sources,
  selected,
  page,
  hasMore,
  timeZone,
}: {
  items: Item[];
  sources: Source[];
  selected?: string;
  page: number;
  hasMore: boolean;
  timeZone: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = new Map(sources.map((source) => [source.id, source.name]));
  const dates = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone });

  async function run(id: string, action: () => Promise<unknown>) {
    setBusy(id);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="items-heading" className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="items-heading" className="text-lg font-semibold">
            What we found
          </h2>
          <p className="text-sm text-muted">Posts are written from these. Block anything you don't want to post about.</p>
        </div>
        <div className="w-full sm:w-56">
          <label htmlFor="filter" className="sr-only">
            Show items from
          </label>
          <select
            id="filter"
            value={selected ?? ""}
            onChange={(event) => router.push(pageLink(event.target.value || undefined, 1), { scroll: false })}
            className={inputStyles}
          >
            <option value="">All sources</option>
            {sources.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {items.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
          Nothing recent here yet. New items appear after the next read.
        </p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-4 sm:flex-nowrap">
              <div className={`grid min-w-0 flex-1 gap-0.5 ${item.blocked ? "opacity-60" : ""}`}>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className={`font-medium break-words hover:underline ${item.blocked ? "line-through" : ""}`}
                >
                  {item.title}
                </a>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  {names.get(item.sourceId)}
                  {item.publishedAt && <span>· {dates.format(new Date(item.publishedAt))}</span>}
                  {item.blocked && <Badge tone="danger">Blocked</Badge>}
                  {item.usedAt && <Badge tone="success">Used</Badge>}
                </p>
                {item.excerpt && !item.blocked && (
                  <p className="line-clamp-2 text-sm break-words text-muted">{item.excerpt}</p>
                )}
              </div>
              <div className="-ml-2 flex shrink-0 gap-0.5 sm:ml-0">
                {!item.blocked && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      run(item.id, async () => {
                        await api("POST", "/api/posts", { itemId: item.id });
                        router.push("/posts");
                      })
                    }
                    aria-label={`Write a draft about ${item.title}`}
                    className={`${actionStyles} text-accent`}
                  >
                    <Icon name="sparkles" /> {item.usedAt ? "Write again" : "Write post"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    run(item.id, () => api("PATCH", `/api/items/${item.id}`, { blocked: !item.blocked }))
                  }
                  aria-label={`${item.blocked ? "Unblock" : "Block"} ${item.title}`}
                  className={actionStyles}
                >
                  {item.blocked ? "Unblock" : "Block"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {(page > 1 || hasMore) && (
        <nav aria-label="Item pages" className="flex items-center gap-4 text-sm">
          {page > 1 && (
            <ButtonLink href={pageLink(selected, page - 1)} variant="quiet" size="sm" icon="chevronLeft">
              Newer
            </ButtonLink>
          )}
          <span className="text-muted">Page {page}</span>
          {hasMore && (
            <ButtonLink href={pageLink(selected, page + 1)} variant="quiet" size="sm">
              Older
            </ButtonLink>
          )}
        </nav>
      )}
    </section>
  );
}
