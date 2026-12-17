"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { providerName } from "@/lib/providers";
import type { Connection } from "@/lib/server";

const statusText = { untested: "Not tested", working: "Working", failed: "Not working" };

export function ConnectionList({
  connections,
  timeZone,
}: {
  connections: Connection[];
  timeZone: string;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<Connection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function askToDelete(connection: Connection) {
    setTarget(connection);
    setError(null);
    dialog.current?.showModal();
  }

  async function confirmDelete() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await api("DELETE", `/api/connections/${target.id}`);
      dialog.current?.close();
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Couldn't delete it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone });

  if (connections.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-line px-4 py-6 text-muted">
        No keys yet. Add your first one below.
      </p>
    );
  }

  return (
    <>
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {connections.map((connection) => (
          <li key={connection.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
            <div className="grid min-w-0 flex-1 basis-48">
              <span className="truncate font-medium">{connection.label}</span>
              <span className="text-sm text-muted">
                {providerName(connection.provider)} · Added {date.format(new Date(connection.createdAt))}
              </span>
            </div>
            <span className="font-mono text-sm">
              <span className="sr-only">Key ending in </span>
              <span aria-hidden>••••</span>
              {connection.secretHint}
            </span>
            <span className="text-sm text-muted">{statusText[connection.status]}</span>
            <button
              type="button"
              onClick={() => askToDelete(connection)}
              aria-label={`Delete ${connection.label}`}
              className="py-2 text-sm text-danger underline underline-offset-4"
            >
              Delete
            </button>
          </li>
        ))}
      </ul>

      <dialog
        ref={dialog}
        aria-labelledby="delete-heading"
        className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-lg border border-line bg-surface p-5 text-ink backdrop:bg-black/50"
      >
        <div className="grid gap-4">
          <h2 id="delete-heading" className="text-lg font-semibold break-words">
            Delete {target?.label}?
          </h2>
          <p className="text-sm text-muted">
            The saved key is removed for good. You can add it again later if you still have it.
          </p>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => dialog.current?.close()}>
              Keep it
            </Button>
            <Button variant="danger" onClick={confirmDelete} disabled={busy}>
              {busy ? "Deleting…" : "Delete key"}
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
