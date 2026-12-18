"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { Post } from "@/lib/server";

/** Approves every post on screen that has no warning. A warning needs a person to look at that post on its own. */
export function ApproveAll({ posts }: { posts: Post[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const clean = posts.filter((post) => post.writing === "ready" && post.problems.length === 0);

  if (clean.length < 2 && !result) return null;

  async function approve() {
    setBusy(true);
    setResult(null);
    try {
      const { posts: done, changed } = await api<{ posts: Post[]; changed: number }>("POST", "/api/posts/decide", {
        decision: "approved",
        posts: clean.map(({ id, version }) => ({ id, version })),
      });
      setResult({
        tone: "success",
        text: `${done.length} approved.${changed > 0 ? ` ${changed} changed since you opened the page, so read ${changed === 1 ? "it" : "them"} again.` : ""}`,
      });
    } catch (error) {
      setResult({ tone: "error", text: error instanceof ApiError ? error.message : "Something went wrong. Try again." });
    } finally {
      router.refresh();
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {clean.length > 1 && (
        <Button icon="check" disabled={busy} onClick={approve}>
          {busy ? "Approving…" : `Approve ${clean.length === posts.length ? `all ${clean.length}` : `the ${clean.length} without warnings`}`}
        </Button>
      )}
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
    </div>
  );
}

/** Gathers this week's posts now instead of waiting for the chosen day. */
export function PrepareNow({ isPreparing }: { isPreparing: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid gap-2">
      <Button
        variant="quiet"
        icon="bolt"
        disabled={busy || isPreparing}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await api("POST", "/api/review/start", {});
          } catch (caught) {
            setError(caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");
          } finally {
            router.refresh();
            setBusy(false);
          }
        }}
      >
        {isPreparing ? "Preparing posts…" : "Prepare this week's posts now"}
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
