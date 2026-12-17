"use client";

import { findPlatform } from "@social/platforms/catalog";
import { useAction } from "@/components/use-action";
import { Notice } from "@/components/ui";
import { api } from "@/lib/api";
import type { Post, Target } from "@/lib/server";

const linkStyles = "text-accent underline underline-offset-4 disabled:opacity-60";

export function PastPost({ post, when, targets }: { post: Post; when: string; targets: (Target & { nextTry: string })[] }) {
  return (
    <li className="grid grid-cols-1 gap-2 px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-4">
        <span className="min-w-0 flex-1 basis-60 truncate font-medium">{post.hook || post.body}</span>
        <span className="text-sm text-muted">{when}</span>
      </div>
      <ul className="grid grid-cols-1 gap-2">
        {targets.map((target) => (
          <TargetRow key={target.id} target={target} />
        ))}
      </ul>
    </li>
  );
}

function TargetRow({ target }: { target: Target & { nextTry: string } }) {
  const { busy, error, run } = useAction();
  const platform = findPlatform(target.platform)?.name ?? target.platform;
  const willRetry = target.status === "publishing" && target.error;
  const status =
    target.status === "published"
      ? { text: target.wasTest ? "Test only, not posted" : "Posted", style: target.wasTest ? "text-muted" : "text-accent" }
      : target.status === "failed"
        ? { text: "Not posted", style: "text-danger" }
        : willRetry
          ? { text: `Trying again at ${target.nextTry}`, style: "text-danger" }
          : { text: "Posting…", style: "text-muted" };
  return (
    <li className="grid gap-1 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span>{platform}</span>
        <span className="min-w-0 truncate text-muted">{target.accountName}</span>
        <span className={`font-medium ${status.style}`}>{status.text}</span>
        {target.url && (
          <a href={target.url} target="_blank" rel="noreferrer" aria-label={`View on ${platform}`} className={linkStyles}>
            View
          </a>
        )}
        {target.status === "failed" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => api("POST", `/api/targets/${target.id}/retry`, {}))}
            aria-label={`Try again on ${platform}`}
            className={linkStyles}
          >
            Try again
          </button>
        )}
      </div>
      {target.error && <p className="text-danger">{target.error}</p>}
      {error && <Notice tone="error">{error}</Notice>}
    </li>
  );
}
