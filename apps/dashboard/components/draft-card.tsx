"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, Field, Notice, TextArea } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api, ApiError } from "@/lib/api";
import type { Post } from "@/lib/server";

const linkStyles = "py-2 text-sm underline underline-offset-4 disabled:opacity-60";

/** `time` is when an approved post goes out or went out, ready to read. */
export function DraftCard({ post, time }: { post: Post; time?: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"read" | "edit" | "rewrite">("read");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  /** Sends the version on screen, so text that changed elsewhere is never approved by mistake. */
  const decide = (decision: "approved" | "skipped" | "reopen") =>
    run(async () => {
      const { changed } = await api<{ changed: number }>("POST", "/api/posts/decide", {
        decision,
        posts: [{ id: post.id, version: post.version }],
      });
      if (changed > 0) {
        router.refresh();
        throw new ApiError("This post changed since you opened the page. Read it again, then decide.");
      }
    });

  const text = [post.hook, post.body].filter(Boolean).join("\n\n");
  const title = post.source?.title ?? "New draft";
  // Changes with the draft, so the browser never shows an old card.
  const version = encodeURIComponent(post.updatedAt);
  const isWriting = post.writing === "writing";
  const isOpen = post.status === "draft" || post.status === "awaiting_approval";

  return (
    <li className="grid grid-cols-1 gap-4 rounded-lg border border-line bg-surface p-5">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted">
        {post.source ? (
          <a href={post.source.url} target="_blank" rel="noreferrer" className="min-w-0 truncate hover:underline">
            From: {title}
          </a>
        ) : (
          <span>{isWriting ? "Reading the source…" : title}</span>
        )}
        {post.writtenBy && <span className="sm:ml-auto">{post.writtenBy}</span>}
      </div>

      {post.status === "approved" && (
        <p className="text-sm">
          {time ?? "Approved, and waiting for an account to post to."}{" "}
          <Link href="/schedule" className="text-accent underline underline-offset-4">
            See the schedule
          </Link>
        </p>
      )}
      {isWriting && (
        <p role="status" className="animate-pulse text-muted motion-reduce:animate-none">
          Writing this draft. It usually takes less than a minute.
        </p>
      )}
      {!isWriting && post.error && <Notice tone="error">{post.error}</Notice>}

      {text && !isWriting && (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-[minmax(0,1fr)_15rem]">
          {mode === "edit" ? (
            <EditDraft post={post} onClose={() => setMode("read")} />
          ) : (
            <div className="grid grid-cols-1 content-start gap-4">
              <p className="max-w-prose break-words whitespace-pre-wrap">{text}</p>
              {isOpen && post.hooks.length > 1 && (
                <details>
                  <summary className="w-fit cursor-pointer py-1 text-sm text-accent">Try another opening line</summary>
                  <ul className="grid gap-1 pt-2">
                    {post.hooks.filter((hook) => hook !== post.hook).map((hook) => (
                      <li key={hook}>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => run(() => api("PATCH", `/api/posts/${post.id}`, { hook }))}
                          className="w-full rounded-md border border-line px-3 py-2 text-left text-sm hover:bg-canvas disabled:opacity-60"
                        >
                          {hook}
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {post.problems.length > 0 && (
                <div className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
                  <p className="font-medium">Check before posting</p>
                  <ul className="list-disc pl-5">
                    {post.problems.map((problem) => (
                      <li key={problem} className="break-words">
                        {problem}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          {post.cardText && (
            <div className="grid max-w-60 content-start gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- private, and already the right size */}
              <img
                src={`/api/posts/${post.id}/card.jpg?v=${version}`}
                alt={`Quote card: ${post.cardText}`}
                loading="lazy"
                className="w-full rounded-md border border-line"
              />
              <div className="flex gap-4">
                <a href={`/api/posts/${post.id}/card.jpg?v=${version}`} target="_blank" className={linkStyles}>
                  Open image
                </a>
                <a href={`/api/posts/${post.id}/video.mp4?v=${version}`} target="_blank" className={linkStyles}>
                  Open video
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === "rewrite" && !isWriting && <RewriteDraft post={post} onClose={() => setMode("read")} />}
      {error && <Notice tone="error">{error}</Notice>}

      {mode === "read" && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-4">
          {post.writing === "ready" && isOpen && (
            <div className="flex gap-2">
              <Button disabled={busy} onClick={() => decide("approved")} aria-label={`Approve: ${title}`}>
                Approve
              </Button>
              <Button variant="quiet" disabled={busy} onClick={() => decide("skipped")} aria-label={`Skip: ${title}`}>
                Skip
              </Button>
            </div>
          )}
          {!isOpen && (
            <Button variant="quiet" disabled={busy} onClick={() => decide("reopen")} aria-label={`Undo: ${title}`}>
              {post.status === "approved" ? "Undo approval" : "Bring it back"}
            </Button>
          )}
          {text && !isWriting && (
            <>
              {isOpen && <button type="button" onClick={() => setMode("edit")} aria-label={`Edit draft: ${title}`} className={linkStyles}>
                Edit
              </button>}
              <button
                type="button"
                onClick={() =>
                  navigator.clipboard.writeText(text).then(
                    () => setCopied(true),
                    () => setError("Your browser didn't allow copying. Select the text instead."),
                  )
                }
                className={linkStyles}
              >
                {copied ? "Copied" : "Copy text"}
              </button>
            </>
          )}
          {!isWriting && isOpen && (
            <button type="button" onClick={() => setMode("rewrite")} aria-label={`Rewrite draft: ${title}`} className={linkStyles}>
              {text ? "Rewrite" : "Try again"}
            </button>
          )}
          <button
            type="button"
            onClick={() => dialog.current?.showModal()}
            aria-label={`Delete draft: ${title}`}
            className={`${linkStyles} ml-auto text-danger`}
          >
            Delete
          </button>
        </div>
      )}

      <dialog
        ref={dialog}
        aria-label="Delete this draft?"
        className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-lg border border-line bg-surface p-5 text-ink backdrop:bg-black/50"
      >
        <div className="grid gap-4">
          <p className="text-lg font-semibold">Delete this draft?</p>
          <p className="text-sm text-muted">
            {post.status === "approved"
              ? "It won't go out. If it's already posted, it stays on the platform."
              : "You can write about the same item again from the Sources page."}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => dialog.current?.close()}>
              Keep it
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api("DELETE", `/api/posts/${post.id}`);
                  dialog.current?.close();
                })
              }
            >
              Delete draft
            </Button>
          </div>
        </div>
      </dialog>
    </li>
  );
}

function EditDraft({ post, onClose }: { post: Post; onClose: () => void }) {
  const router = useRouter();
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    await api("PATCH", `/api/posts/${post.id}`, {
      hook: form.get(`hook-${post.id}`),
      body: form.get(`body-${post.id}`),
      cardText: form.get(`card-${post.id}`),
    });
    router.refresh();
    onClose();
  });
  return (
    <form method="post" onSubmit={onSubmit} className="grid content-start gap-4">
      <TextArea id={`hook-${post.id}`} label="Opening line" defaultValue={post.hook} maxLength={1000} rows={2} />
      <TextArea id={`body-${post.id}`} label="Post" defaultValue={post.body} rows={12} required />
      <Field id={`card-${post.id}`} label="Words on the card" defaultValue={post.cardText ?? ""} maxLength={200} required />
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function RewriteDraft({ post, onClose }: { post: Post; onClose: () => void }) {
  const router = useRouter();
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    await api("POST", `/api/posts/${post.id}/rewrite`, { note: form.get(`note-${post.id}`) });
    router.refresh();
    onClose();
  });
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3 border-t border-line pt-4">
      <Field
        id={`note-${post.id}`}
        label="What should change? (optional)"
        placeholder="Make it shorter, and start with the result"
        hint={post.body ? "The new version replaces this one." : undefined}
        maxLength={500}
        autoComplete="off"
      />
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Starting…" : "Write it again"}
        </Button>
        <Button type="button" variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
