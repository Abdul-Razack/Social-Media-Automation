"use client";

import { SOURCE_TYPES } from "@social/sources/catalog";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, Field, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api, ApiError } from "@/lib/api";
import type { Source, SourceLimits } from "@/lib/server";
import { OptionFields, readOptions } from "./option-fields";

const linkStyles = "py-2 text-sm underline underline-offset-4 disabled:opacity-60";
const dialogStyles =
  "m-auto w-[min(32rem,calc(100%-2rem))] rounded-lg border border-line bg-surface p-5 text-ink backdrop:bg-black/50";

function timeAgo(date: string) {
  const minutes = Math.round((Date.now() - new Date(date).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  const format = new Intl.RelativeTimeFormat("en");
  if (minutes < 60) return format.format(-minutes, "minute");
  if (minutes < 1440) return format.format(-Math.round(minutes / 60), "hour");
  return format.format(-Math.round(minutes / 1440), "day");
}

function statusOf({ active, problem }: Source) {
  if (!active) return { text: "Paused", style: "text-muted" };
  return problem ? { text: "Having trouble", style: "text-danger" } : { text: "Working", style: "text-accent" };
}

export function SourceList({ sources, limits }: { sources: Source[]; limits: SourceLimits }) {
  const router = useRouter();
  const editDialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<Source | null>(null);
  const [deleting, setDeleting] = useState<Source | null>(null);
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
      setError(caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");
    } finally {
      setBusy(null);
    }
  }

  if (sources.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-line px-4 py-6 text-muted">
        No sources yet. Add your first one below.
      </p>
    );
  }

  return (
    <div className="grid gap-3">
      {error && !deleting && <Notice tone="error">{error}</Notice>}
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {sources.map((source) => {
          const { id, name } = source;
          const status = statusOf(source);
          return (
            <li key={id} className="grid gap-1 px-4 py-3">
              <div className="flex items-baseline gap-x-3">
                <a
                  href={source.address}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 truncate font-medium hover:underline"
                >
                  {name}
                </a>
                <span className={`ml-auto shrink-0 text-sm font-medium ${status.style}`}>{status.text}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4">
                <span className="text-sm text-muted">
                  {SOURCE_TYPES.find((type) => type.id === source.type)?.name ?? source.type}
                  {source.author && ` · ${source.author}`} · {source.itemCount}{" "}
                  {source.itemCount === 1 ? "item" : "items"}
                  {source.lastFetchedAt && (
                    // The server and the browser can be a minute apart.
                    <span suppressHydrationWarning> · Read {timeAgo(source.lastFetchedAt)}</span>
                  )}
                </span>
                <div className="ml-auto flex gap-4">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => run(`read:${id}`, () => api("POST", `/api/sources/${id}/refresh`, {}))}
                    aria-label={`Read ${name} now`}
                    className={linkStyles}
                  >
                    {busy === `read:${id}` ? "Reading…" : "Read now"}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      run(`pause:${id}`, () => api("PATCH", `/api/sources/${id}`, { active: !source.active }))
                    }
                    aria-label={`${source.active ? "Pause" : "Resume"} ${name}`}
                    className={linkStyles}
                  >
                    {source.active ? "Pause" : "Resume"}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      setEditing(source);
                      editDialog.current?.showModal();
                    }}
                    aria-label={`Edit ${name}`}
                    className={linkStyles}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      setError(null);
                      setDeleting(source);
                      deleteDialog.current?.showModal();
                    }}
                    aria-label={`Delete ${name}`}
                    className={`${linkStyles} text-danger`}
                  >
                    Delete
                  </button>
                </div>
              </div>
              {source.problem && <p className="text-sm text-danger">{source.problem}</p>}
            </li>
          );
        })}
      </ul>

      <dialog
        ref={editDialog}
        aria-labelledby="edit-heading"
        onClose={() => setEditing(null)}
        className={dialogStyles}
      >
        {editing && (
          <EditSource source={editing} limits={limits} onClose={() => editDialog.current?.close()} />
        )}
      </dialog>

      <dialog
        ref={deleteDialog}
        aria-labelledby="delete-heading"
        onClose={() => setDeleting(null)}
        className={dialogStyles}
      >
        <div className="grid gap-4">
          <h2 id="delete-heading" className="text-lg font-semibold break-words">
            Delete {deleting?.name}?
          </h2>
          <p className="text-sm text-muted">
            Its {deleting?.itemCount} {deleting?.itemCount === 1 ? "item is" : "items are"} removed too.
          </p>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => deleteDialog.current?.close()}>
              Keep it
            </Button>
            <Button
              variant="danger"
              disabled={busy !== null}
              onClick={() =>
                deleting &&
                run("delete", async () => {
                  await api("DELETE", `/api/sources/${deleting.id}`);
                  deleteDialog.current?.close();
                })
              }
            >
              {busy === "delete" ? "Deleting…" : "Delete source"}
            </Button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

function EditSource({ source, limits, onClose }: { source: Source; limits: SourceLimits; onClose: () => void }) {
  const router = useRouter();
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const { author, ...options } = readOptions(form);
    await api("PATCH", `/api/sources/${source.id}`, {
      name: form.get("name"),
      ...(source.type === "github" && { author: author || null }),
      ...options,
    });
    router.refresh();
    onClose();
  });

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4">
      <h2 id="edit-heading" className="text-lg font-semibold">
        Edit source
      </h2>
      <Field id="edit-name" name="name" label="Name" defaultValue={source.name} maxLength={120} autoComplete="off" required />
      <OptionFields prefix="edit" type={source.type} limits={limits} source={source} />
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
