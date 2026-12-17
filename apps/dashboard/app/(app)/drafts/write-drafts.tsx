"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Field, inputStyles, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { Source } from "@/lib/server";

const linkStyles = "text-accent underline underline-offset-4";

export function WriteDrafts({
  sources,
  unusedItems,
  maxBatch,
  hasKey,
}: {
  sources: Source[];
  unusedItems: number;
  maxBatch: number;
  hasKey: boolean;
}) {
  const router = useRouter();
  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    const sourceId = form.get("source");
    await api("POST", "/api/posts", { count: Number(form.get("count")), ...(sourceId && { sourceId }) });
    router.push("/drafts");
    router.refresh();
  });

  if (!hasKey || sources.length === 0) {
    return (
      <p className="rounded-lg border border-line bg-surface p-5">
        To write drafts, first{" "}
        {!hasKey && <Link href="/connections" className={linkStyles}>add an AI key</Link>}
        {!hasKey && sources.length === 0 && " and "}
        {sources.length === 0 && <Link href="/sources" className={linkStyles}>add a source</Link>}.
      </p>
    );
  }
  return (
    <section aria-labelledby="write-heading" className="grid gap-4 rounded-lg border border-line bg-surface p-5">
      <div className="grid gap-1">
        <h2 id="write-heading" className="text-lg font-semibold">
          Write new drafts
        </h2>
        <p className="text-sm text-muted">
          {unusedItems === 0
            ? "Everything from your sources is used. New items appear as your sources are read."
            : `${unusedItems} unused ${unusedItems === 1 ? "item" : "items"} from your sources. The newest go first.`}
        </p>
      </div>
      <form method="post" onSubmit={onSubmit} onChange={clearError} className="grid items-end gap-4 sm:grid-cols-[8rem_1fr_auto]">
        <Field id="count" label="How many" type="number" min={1} max={maxBatch} defaultValue={Math.min(3, maxBatch)} required />
        <div className="grid gap-1.5">
          <label htmlFor="source" className="text-sm font-medium">
            About
          </label>
          <select id="source" name="source" className={inputStyles}>
            <option value="">A mix of all sources</option>
            {sources.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={busy || unusedItems === 0}>
          {busy ? "Starting…" : "Write drafts"}
        </Button>
      </form>
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
}
