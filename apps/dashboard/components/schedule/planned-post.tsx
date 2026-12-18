"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { actionStyles, Badge, Button, dialogStyles, Field, Notice } from "@/components/ui";
import { useAction } from "@/components/use-action";
import { api } from "@/lib/api";
import type { Post } from "@/lib/server";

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
  // Changes with the post, so the browser never shows an old card.
  const version = encodeURIComponent(post.updatedAt);
  return (
    <li className="grid gap-3 px-5 py-4">
      <div className="flex items-start gap-4">
        {post.cardText ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, and already the right size
          <img src={`/api/posts/${post.id}/card.jpg?v=${version}`} alt="" loading="lazy" className="size-16 shrink-0 rounded-lg border border-line object-cover" />
        ) : (
          <span className="grid size-16 shrink-0 place-items-center rounded-lg bg-subtle text-muted">
            <Icon name="posts" className="size-5" />
          </span>
        )}
        <div className="grid min-w-0 flex-1 gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={when === "Going out now" ? "accent" : when ? "success" : "warning"} dot>
              {when ?? "Waiting for an account"}
            </Badge>
          </div>
          <p className="line-clamp-2 text-sm font-medium break-words">{title}</p>
        </div>
      </div>
      {changing ? (
        <form
          method="post"
          onSubmit={async (event) => {
            event.preventDefault();
            const at = new FormData(event.currentTarget).get(`at-${post.id}`);
            if (await run(() => api("PUT", `/api/posts/${post.id}/time`, { at }))) setChanging(false);
          }}
          className="flex flex-wrap items-end gap-3 sm:pl-20"
        >
          <Field id={`at-${post.id}`} label="New date and time" type="datetime-local" defaultValue={field} required />
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
          <Button variant="quiet" onClick={() => setChanging(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="-ml-2 flex flex-wrap gap-0.5 sm:pl-20">
          {canPost && (
            <>
              <button type="button" disabled={busy} onClick={() => dialog.current?.showModal()} aria-label={`Post now: ${title}`} className={actionStyles}>
                <Icon name="send" /> Post now
              </button>
              <button type="button" disabled={busy} onClick={() => setChanging(true)} aria-label={`Change time: ${title}`} className={actionStyles}>
                <Icon name="clock" /> Change time
              </button>
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => api("POST", "/api/posts/decide", { decision: "reopen", posts: [{ id: post.id, version: post.version }] }))}
            aria-label={`Undo approval: ${title}`}
            className={actionStyles}
          >
            <Icon name="arrowLeft" /> Undo approval
          </button>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <dialog ref={dialog} aria-label="Post this now?" className={dialogStyles}>
        <div className="grid gap-4">
          <p className="text-lg font-semibold">Post this now?</p>
          <p className="max-h-60 overflow-auto rounded-lg bg-subtle px-3 py-2 text-sm break-words whitespace-pre-wrap">
            {[post.hook, post.body].filter(Boolean).join("\n\n")}
          </p>
          <p className="text-sm text-muted">It goes to every account that&apos;s switched on. You can&apos;t take it back from here.</p>
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => dialog.current?.close()}>
              Not yet
            </Button>
            <Button
              icon="send"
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
