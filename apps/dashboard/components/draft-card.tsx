"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { actionStyles, Avatar, Badge, Button, dialogStyles, Field, Notice, TextArea } from "@/components/ui";
import { PicturePanel, usePicturePanel } from "@/components/picture-panel";
import { useSubmit } from "@/components/use-submit";
import { api, ApiError } from "@/lib/api";
import type { Post } from "@/lib/server";

function statusOf(post: Post) {
  if (post.writing === "writing") return { tone: "accent" as const, text: "Writing…" };
  if (post.writing === "failed") return { tone: "danger" as const, text: "Couldn't write" };
  if (post.status === "approved") return { tone: "success" as const, text: "Approved" };
  if (post.status === "skipped") return { tone: "neutral" as const, text: "Skipped" };
  if (post.problems.length > 0) return { tone: "warning" as const, text: "Check before posting" };
  return { tone: "accent" as const, text: post.status === "awaiting_approval" ? "In this week's review" : "Ready for review" };
}

/** Shown the way it will look on a feed. `time` is when an approved post goes out or went out, ready to read. */
export function DraftCard({ post, author, time }: { post: Post; author: string; time?: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"read" | "edit" | "rewrite">("read");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [picturing, setPicturing] = usePicturePanel(post.id);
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
  const status = statusOf(post);

  return (
    <li className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
      <div className="grid gap-4 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <Avatar name={author} className="size-11 text-base" />
          <div className="grid min-w-0 flex-1 gap-0.5">
            <span className="font-semibold">{author}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
              {post.source ? (
                <a href={post.source.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 hover:text-ink hover:underline">
                  <Icon name="link" className="size-3" />
                  <span className="truncate">{title}</span>
                </a>
              ) : (
                <span>{isWriting ? "Reading the source…" : title}</span>
              )}
            </span>
          </div>
          <Badge tone={status.tone} dot>
            {status.text}
          </Badge>
        </div>

        {post.status === "approved" && (
          <Notice tone="success">
            {time ?? "Approved, and waiting for an account to post to."} <Link href="/posts?tab=scheduled">See what&apos;s scheduled</Link>
          </Notice>
        )}
        {isWriting && (
          <div role="status" className="grid gap-2" aria-label="Writing this draft. It usually takes less than a minute.">
            <span className="h-3 w-11/12 animate-pulse rounded bg-subtle motion-reduce:animate-none" />
            <span className="h-3 w-4/5 animate-pulse rounded bg-subtle motion-reduce:animate-none" />
            <span className="h-3 w-2/3 animate-pulse rounded bg-subtle motion-reduce:animate-none" />
            <span className="pt-1 text-sm text-muted">Writing this draft. It usually takes less than a minute.</span>
          </div>
        )}
        {!isWriting && post.error && <Notice tone="error">{post.error}</Notice>}

        {text && !isWriting && mode === "edit" && <EditDraft post={post} onClose={() => setMode("read")} />}
        {text && !isWriting && mode !== "edit" && (
          <>
            <p className="max-w-prose leading-relaxed break-words whitespace-pre-wrap">{text}</p>
            {post.cardText && (
              <div className="grid gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- private, and already the right size */}
                <img
                  src={`/api/posts/${post.id}/card.jpg?v=${version}`}
                  alt={post.picture ? `${post.cardText}, with a picture` : `Quote card: ${post.cardText}`}
                  loading="lazy"
                  className="w-full max-w-sm rounded-xl border border-line"
                />
                <div className="flex gap-1">
                  <a href={`/api/posts/${post.id}/card.jpg?v=${version}`} target="_blank" className={actionStyles}>
                    <Icon name="image" /> Image
                  </a>
                  <a href={`/api/posts/${post.id}/video.mp4?v=${version}`} target="_blank" className={actionStyles}>
                    <Icon name="video" /> Video
                  </a>
                  {isOpen && (
                    <button
                      type="button"
                      aria-expanded={picturing}
                      onClick={() => setPicturing(!picturing)}
                      className={actionStyles}
                    >
                      <Icon name="pen" /> {post.picture === null ? "Add a picture" : "Change picture"}
                    </button>
                  )}
                </div>
                {isOpen && picturing && <PicturePanel post={post} onClose={() => setPicturing(false)} />}
              </div>
            )}
            {isOpen && post.hooks.length > 1 && (
              <details className="group rounded-lg border border-line">
                <summary className="flex items-center gap-2 px-3 py-2 text-sm font-medium text-accent">
                  <Icon name="sparkles" /> Try another opening line
                </summary>
                <ul className="grid gap-1 px-2 pb-2">
                  {post.hooks.filter((hook) => hook !== post.hook).map((hook) => (
                    <li key={hook}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => run(() => api("PATCH", `/api/posts/${post.id}`, { hook }))}
                        className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-subtle disabled:opacity-60"
                      >
                        {hook}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {post.problems.length > 0 && (
              <Notice tone="warning">
                <p className="font-semibold">Check before posting</p>
                <ul className="list-disc pl-5">
                  {post.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </Notice>
            )}
          </>
        )}

        {mode === "rewrite" && !isWriting && <RewriteDraft post={post} onClose={() => setMode("read")} />}
        {error && <Notice tone="error">{error}</Notice>}
      </div>

      {mode === "read" && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line bg-subtle/60 px-5 py-3 sm:px-6">
          {post.writing === "ready" && isOpen && (
            <>
              <Button size="sm" icon="check" disabled={busy} onClick={() => decide("approved")} aria-label={`Approve: ${title}`}>
                Approve
              </Button>
              <Button size="sm" variant="quiet" disabled={busy} onClick={() => decide("skipped")} aria-label={`Skip: ${title}`}>
                Skip
              </Button>
            </>
          )}
          {!isOpen && (
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => decide("reopen")} aria-label={`Undo: ${title}`}>
              {post.status === "approved" ? "Undo approval" : "Bring it back"}
            </Button>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-0.5">
            {text && !isWriting && isOpen && (
              <button type="button" onClick={() => setMode("edit")} aria-label={`Edit draft: ${title}`} className={actionStyles}>
                <Icon name="pen" /> Edit
              </button>
            )}
            {!isWriting && isOpen && (
              <button type="button" onClick={() => setMode("rewrite")} aria-label={`Rewrite draft: ${title}`} className={actionStyles}>
                <Icon name="refresh" /> {text ? "Rewrite" : "Try again"}
              </button>
            )}
            {text && !isWriting && (
              <button
                type="button"
                onClick={() =>
                  navigator.clipboard.writeText(text).then(
                    () => setCopied(true),
                    () => setError("Your browser didn't allow copying. Select the text instead."),
                  )
                }
                className={actionStyles}
              >
                <Icon name={copied ? "check" : "copy"} /> {copied ? "Copied" : "Copy"}
              </button>
            )}
            <button
              type="button"
              onClick={() => dialog.current?.showModal()}
              aria-label={`Delete draft: ${title}`}
              title="Delete"
              className={`${actionStyles} hover:text-danger`}
            >
              <Icon name="trash" />
            </button>
          </div>
        </div>
      )}

      <dialog ref={dialog} aria-label="Delete this draft?" className={dialogStyles}>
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
        <Button variant="quiet" onClick={onClose}>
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
    <form method="post" onSubmit={onSubmit} className="grid gap-3 rounded-xl border border-line bg-subtle/60 p-4">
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
        <Button type="submit" icon="sparkles" disabled={busy}>
          {busy ? "Starting…" : "Write it again"}
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
