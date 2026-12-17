"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { Post } from "@/lib/server";

export function ReviewActions({ posts, isPreparing }: { posts: Post[]; isPreparing: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  // A warning needs a person to look at that post on its own.
  const clean = posts.filter((post) => post.writing === "ready" && post.problems.length === 0);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setResult(null);
    try {
      const text = await action();
      if (text) setResult({ tone: "info", text });
    } catch (error) {
      setResult({ tone: "error", text: error instanceof ApiError ? error.message : "Something went wrong. Try again." });
    } finally {
      router.refresh();
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {clean.length > 1 && (
          <Button
            disabled={busy}
            onClick={() =>
              run(async () => {
                const { posts: done, changed } = await api<{ posts: Post[]; changed: number }>("POST", "/api/posts/decide", {
                  decision: "approved",
                  posts: clean.map(({ id, version }) => ({ id, version })),
                });
                return `${done.length} approved.${changed > 0 ? ` ${changed} changed since you opened the page, so read ${changed === 1 ? "it" : "them"} again.` : ""}`;
              })
            }
          >
            Approve {clean.length === posts.length ? `all ${clean.length}` : `the ${clean.length} without warnings`}
          </Button>
        )}
        <Button
          variant={clean.length > 1 ? "quiet" : "primary"}
          disabled={busy || isPreparing}
          onClick={() => run(async () => (await api("POST", "/api/review/start", {}), null))}
        >
          {isPreparing ? "Preparing posts…" : "Prepare posts now"}
        </Button>
      </div>
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
    </div>
  );
}
