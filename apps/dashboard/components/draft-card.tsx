"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { actionStyles, Badge, Button, dialogStyles, Field, Notice, TextArea } from "@/components/ui";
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

/** One draft: its text, its card, and what can be done with it. `time` is when an approved post goes out or went out, ready to read. */
export function DraftCard({ post, time }: { post: Post; time?: string }) {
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
      <div className="grid grid-cols-1 gap-4 p-4 sm:p-5">
        <div className="flex items-center gap-3">
          {post.source ? (
            <a
              href={post.source.url}
              target="_blank"
              rel="noreferrer"
              className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-muted hover:text-ink"
            >
              <Icon name="link" className="size-3.5 shrink-0" />
              <span className="truncate">{title}</span>
            </a>
          ) : (
            <span className="min-w-0 flex-1 truncate text-sm text-muted">{isWriting ? "Reading the source…" : title}</span>
          )}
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_13rem] sm:gap-6">
            <FoldedText text={text} />
            {post.cardText && (
              <div className="grid content-start gap-1.5 justify-self-start sm:justify-self-stretch">
                <a
                  href={`/api/posts/${post.id}/card.jpg?v=${version}`}
                  target="_blank"
                  title="Open the full-size picture"
                  className="block w-44 overflow-hidden rounded-xl border border-line sm:w-full"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- private, and already the right size */}
                  <img
                    src={`/api/posts/${post.id}/card.jpg?size=small&v=${version}`}
                    alt={post.picture ? `${post.cardText}, with a picture` : `Quote card: ${post.cardText}`}
                    loading="lazy"
                    decoding="async"
                    width={540}
                    height={540}
                    className="aspect-square w-full bg-subtle object-cover"
                  />
                </a>
                <div className="flex flex-wrap gap-0.5">
                  <a href={`/api/posts/${post.id}/video.mp4?v=${version}`} target="_blank" className={actionStyles}>
                    <Icon name="video" /> Video
                  </a>
                  {isOpen && (
                    <button type="button" aria-expanded={picturing} onClick={() => setPicturing(!picturing)} className={actionStyles}>
                      <Icon name="image" /> Picture
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
        {text && !isWriting && mode !== "edit" && isOpen && picturing && (
          <PicturePanel post={post} onClose={() => setPicturing(false)} />
        )}
        {text && !isWriting && mode !== "edit" && post.problems.length > 0 && (
          <Notice tone="warning">
            <p className="font-semibold">Check before posting</p>
            <ul className="list-disc pl-5">
              {post.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </Notice>
        )}

        {mode === "rewrite" && !isWriting && <RewriteDraft post={post} onClose={() => setMode("read")} />}
        {error && <Notice tone="error">{error}</Notice>}
      </div>

      {mode === "read" && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5 sm:px-5">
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
          <div className="ml-auto flex items-center gap-0.5">
            {text && !isWriting && isOpen && (
              <button type="button" onClick={() => setMode("edit")} aria-label={`Edit draft: ${title}`} className={actionStyles}>
                <Icon name="pen" /> <span className="max-sm:sr-only">Edit</span>
              </button>
            )}
            {!isWriting && isOpen && (
              <button type="button" onClick={() => setMode("rewrite")} aria-label={`Rewrite draft: ${title}`} className={actionStyles}>
                <Icon name="refresh" /> <span className="max-sm:sr-only">{text ? "Rewrite" : "Try again"}</span>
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
                aria-label={copied ? "Copied" : `Copy the text: ${title}`}
                title={copied ? "Copied" : "Copy the text"}
                className={actionStyles}
              >
                <Icon name={copied ? "check" : "copy"} />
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
  const [hook, setHook] = useState(post.hook);
  const others = post.hooks.filter((option) => option !== hook);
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
      <div className="grid gap-2">
        <TextArea
          id={`hook-${post.id}`}
          label="Opening line"
          value={hook}
          onChange={(event) => setHook(event.target.value)}
          maxLength={1000}
          rows={2}
        />
        {others.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="text-muted">Or use:</span>
            {others.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setHook(option)}
                className="max-w-full truncate rounded-full border border-line px-3 py-1 text-left hover:border-accent hover:text-accent"
              >
                {option}
              </button>
            ))}
          </div>
        )}
      </div>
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

/** Long posts show their first lines, so a list of drafts stays short. */
function FoldedText({ text }: { text: string }) {
  const box = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (element && !open) setLong(element.scrollHeight > element.clientHeight + 4);
  }, [text, open]);
  return (
    <div className="grid min-w-0 content-start gap-1">
      <p ref={box} className={`leading-relaxed break-words whitespace-pre-wrap ${open ? "" : "line-clamp-7"}`}>
        {text}
      </p>
      {(long || open) && (
        <button type="button" onClick={() => setOpen(!open)} className="justify-self-start text-sm font-medium text-accent hover:underline">
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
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
