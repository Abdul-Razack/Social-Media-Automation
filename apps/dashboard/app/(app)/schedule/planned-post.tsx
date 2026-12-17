"use client";

import { useRef, useState } from "react";
import { Button, Field, Notice } from "@/components/ui";
import { useAction } from "@/components/use-action";
import { api } from "@/lib/api";
import type { Post } from "@/lib/server";

const linkStyles = "py-2 text-sm underline underline-offset-4 disabled:opacity-60";

export function PlannedPost({
  post,
  when,
  field,
  canPost,
}: {
  post: Post;
  when: string | null;
  field: string;
  canPost: boolean;
}) {
  const { busy, error, run } = useAction();
  const [changing, setChanging] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = post.hook || post.body;
  return (
    <li className="grid grid-cols-1 gap-2 px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-4">
        <span className="min-w-0 flex-1 basis-60 truncate font-medium">{title}</span>
        <span className="text-sm text-muted">{when ?? "Waiting for an account"}</span>
      </div>
      {changing ? (
        <form
          method="post"
          onSubmit={async (event) => {
            event.preventDefault();
            const at = new FormData(event.currentTarget).get(`at-${post.id}`);
            if (await run(() => api("PUT", `/api/posts/${post.id}/time`, { at }))) setChanging(false);
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <Field id={`at-${post.id}`} label="New date and time" type="datetime-local" defaultValue={field} required />
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
          <Button type="button" variant="quiet" onClick={() => setChanging(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-x-5">
          {canPost && (
            <>
              <button type="button" disabled={busy} onClick={() => dialog.current?.showModal()} aria-label={`Post now: ${title}`} className={linkStyles}>
                Post now
              </button>
              <button type="button" disabled={busy} onClick={() => setChanging(true)} aria-label={`Change time: ${title}`} className={linkStyles}>
                Change time
              </button>
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => api("POST", "/api/posts/decide", { decision: "reopen", posts: [{ id: post.id, version: post.version }] }))}
            aria-label={`Undo approval: ${title}`}
            className={linkStyles}
          >
            Undo approval
          </button>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <dialog
        ref={dialog}
        aria-label="Post this now?"
        className="m-auto w-[min(30rem,calc(100%-2rem))] rounded-lg border border-line bg-surface p-5 text-ink backdrop:bg-black/50"
      >
        <div className="grid gap-4">
          <p className="text-lg font-semibold">Post this now?</p>
          <p className="max-h-60 overflow-auto rounded-md bg-canvas px-3 py-2 text-sm break-words whitespace-pre-wrap">
            {[post.hook, post.body].filter(Boolean).join("\n\n")}
          </p>
          <p className="text-sm text-muted">It goes to every account that&apos;s switched on. You can&apos;t take it back from here.</p>
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => dialog.current?.close()}>
              Not yet
            </Button>
            <Button
              disabled={busy}
              onClick={async () => {
                await run(() => api("POST", `/api/posts/${post.id}/publish-now`, {}));
                dialog.current?.close();
              }}
            >
              Post now
            </Button>
          </div>
        </div>
      </dialog>
    </li>
  );
}
