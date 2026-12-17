"use client";

import { findProvider } from "@social/providers/catalog";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { Connection } from "@/lib/server";
import { ModelPicker } from "./model-picker";

const statuses = {
  untested: { text: "Not tested", style: "text-muted" },
  working: { text: "Working", style: "text-accent" },
  failed: { text: "Not working", style: "text-danger" },
};

/** A good key can still hit a limit or an outage, so don't call it working then. */
const statusOf = ({ status, problem }: Connection) =>
  status === "working" && problem ? { text: "Having trouble", style: "text-danger" } : statuses[status];

const linkStyles = "py-2 text-sm underline underline-offset-4 disabled:opacity-60";

const readable = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong. Try again.";

export function ConnectionList({ connections }: { connections: Connection[] }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const modelDialog = useRef<HTMLDialogElement>(null);
  const [choosing, setChoosing] = useState<Connection | null>(null);
  const [target, setTarget] = useState<Connection | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Runs one action at a time. `name` says which button is busy. */
  async function run(name: string, action: () => Promise<unknown>) {
    setBusy(name);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (caught) {
      setError(readable(caught));
    } finally {
      setBusy(null);
    }
  }

  function askToDelete(connection: Connection) {
    setTarget(connection);
    setError(null);
    dialog.current?.showModal();
  }

  if (connections.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-line px-4 py-6 text-muted">
        No keys yet. Add your first one below.
      </p>
    );
  }

  return (
    <div className="grid gap-3">
      {error && !dialog.current?.open && <Notice tone="error">{error}</Notice>}
      <ol className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {connections.map((connection, index) => {
          const { id, label } = connection;
          const provider = findProvider(connection.provider);
          const status = statusOf(connection);
          return (
            <li key={id} className="grid gap-1 px-4 py-3">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="min-w-0 truncate font-medium">{label}</span>
                <span className="text-sm text-muted">{index === 0 ? "Used first" : `Backup ${index}`}</span>
                <span className={`ml-auto text-sm font-medium ${status.style}`}>{status.text}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4">
                <span className="text-sm text-muted">
                  {provider?.name ?? connection.provider}
                  {connection.model && ` · ${connection.model}`}
                </span>
                <span className="font-mono text-sm">
                  <span className="sr-only">Key ending in </span>
                  <span aria-hidden>••••</span>
                  {connection.secretHint}
                </span>
                <div className="ml-auto flex gap-4">
                  {index > 0 && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => run(`first:${id}`, () => api("POST", `/api/connections/${id}/use-first`, {}))}
                      aria-label={`Use ${label} first`}
                      className={linkStyles}
                    >
                      Use first
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => run(`test:${id}`, () => api("POST", `/api/connections/${id}/test`, {}))}
                    aria-label={`Test ${label}`}
                    className={linkStyles}
                  >
                    {busy === `test:${id}` ? "Testing…" : "Test"}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      setChoosing(connection);
                      modelDialog.current?.showModal();
                    }}
                    aria-label={`Change the model for ${label}`}
                    className={linkStyles}
                  >
                    Model
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => askToDelete(connection)}
                    aria-label={`Delete ${label}`}
                    className={`${linkStyles} text-danger`}
                  >
                    Delete
                  </button>
                </div>
              </div>
              {connection.problem && <p className="text-sm text-danger">{connection.problem}</p>}
            </li>
          );
        })}
      </ol>

      <dialog
        ref={modelDialog}
        aria-labelledby="model-heading"
        onClose={() => setChoosing(null)}
        className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-lg border border-line bg-surface p-5 text-ink backdrop:bg-black/50"
      >
        {choosing && <ModelPicker connection={choosing} onClose={() => modelDialog.current?.close()} />}
      </dialog>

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
            <Button
              variant="danger"
              disabled={busy !== null}
              onClick={() =>
                target &&
                run("delete", async () => {
                  await api("DELETE", `/api/connections/${target.id}`);
                  dialog.current?.close();
                })
              }
            >
              {busy === "delete" ? "Deleting…" : "Delete key"}
            </Button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
