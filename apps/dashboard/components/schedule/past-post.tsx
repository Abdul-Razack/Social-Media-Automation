"use client";

import { findPlatform } from "@social/platforms/catalog";
import { Icon } from "@/components/icons";
import { useAction } from "@/components/use-action";
import { actionStyles, Badge, type BadgeTone, Notice } from "@/components/ui";
import { api } from "@/lib/api";
import type { Post, Target } from "@/lib/server";

export function PastPost({ post, when, targets }: { post: Post; when: string; targets: (Target & { nextTry: string })[] }) {
  return (
    <li className="grid gap-3 px-5 py-4">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="min-w-0 flex-1 basis-60 line-clamp-2 text-sm font-medium break-words">{post.hook || post.body}</span>
        <span className="text-xs text-muted">{when}</span>
      </div>
      <ul className="grid gap-2">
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
  const status: { text: string; tone: BadgeTone } =
    target.status === "published"
      ? target.wasTest
        ? { text: "Test only, not posted", tone: "neutral" }
        : { text: "Posted", tone: "success" }
      : target.status === "failed"
        ? { text: "Not posted", tone: "danger" }
        : willRetry
          ? { text: `Trying again at ${target.nextTry}`, tone: "warning" }
          : { text: "Posting…", tone: "accent" };
  return (
    <li className="grid gap-1.5 rounded-lg bg-subtle/70 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{platform}</span>
        <span className="min-w-0 truncate text-muted">{target.accountName}</span>
        <Badge tone={status.tone} dot>
          {status.text}
        </Badge>
        <div className="ml-auto flex gap-0.5">
          {target.url && (
            <a href={target.url} target="_blank" rel="noreferrer" aria-label={`View on ${platform}`} className={actionStyles}>
              <Icon name="external" /> View
            </a>
          )}
          {target.status === "failed" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => api("POST", `/api/targets/${target.id}/retry`, {}))}
              aria-label={`Try again on ${platform}`}
              className={actionStyles}
            >
              <Icon name="refresh" /> Try again
            </button>
          )}
        </div>
      </div>
      {target.error && <p className="text-danger">{target.error}</p>}
      {error && <Notice tone="error">{error}</Notice>}
    </li>
  );
}
