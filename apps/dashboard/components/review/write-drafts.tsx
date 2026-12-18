"use client";

import { useRouter } from "next/navigation";
import { useRef } from "react";
import { Button, ButtonLink, dialogStyles, Field, inputStyles, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { Source } from "@/lib/server";

/** A button that opens a small form to write new drafts now. */
export function WriteDrafts({
  sources,
  unusedItems,
  maxBatch,
  hasKey,
  variant = "primary",
}: {
  sources: Source[];
  unusedItems: number;
  maxBatch: number;
  hasKey: boolean;
  variant?: "primary" | "quiet";
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    const sourceId = form.get("source");
    await api("POST", "/api/posts", { count: Number(form.get("count")), ...(sourceId && { sourceId }) });
    dialog.current?.close();
    router.push("/posts");
    router.refresh();
  });

  if (!hasKey || sources.length === 0) {
    return (
      <ButtonLink href="/setup" variant={variant} icon="sparkles">
        Finish setup to write drafts
      </ButtonLink>
    );
  }
  return (
    <>
      <Button variant={variant} icon="sparkles" onClick={() => dialog.current?.showModal()}>
        Write drafts
      </Button>
      <dialog ref={dialog} aria-labelledby="write-heading" className={dialogStyles}>
        <form method="post" onSubmit={onSubmit} onChange={clearError} className="grid gap-5">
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
          <div className="grid gap-4 sm:grid-cols-[7rem_1fr]">
            <Field id="count" label="How many" type="number" min={1} max={maxBatch} defaultValue={Math.min(3, maxBatch)} required />
            <div className="grid content-start gap-1.5">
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
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button type="submit" icon="sparkles" disabled={busy || unusedItems === 0}>
              {busy ? "Starting…" : "Write drafts"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
