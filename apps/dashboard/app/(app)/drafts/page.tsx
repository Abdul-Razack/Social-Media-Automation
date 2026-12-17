import type { Metadata } from "next";
import Link from "next/link";
import { getConnections, getPosts, getSources } from "@/lib/server";
import { AutoRefresh } from "./auto-refresh";
import { DraftCard } from "./draft-card";
import { WriteDrafts } from "./write-drafts";

export const metadata: Metadata = { title: "Drafts" };

export default async function DraftsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const page = Math.min(Math.max(Math.trunc(Number(query.page)) || 1, 1), 1000);
  const [{ posts, hasMore, unusedItems, maxBatch }, { sources }, connections] = await Promise.all([
    getPosts(page),
    getSources(),
    getConnections(),
  ]);

  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Drafts</h1>
        <p className="max-w-prose text-muted">
          Each draft comes with a quote card and a short video. Nothing is posted from here yet.
        </p>
      </div>
      <WriteDrafts sources={sources} unusedItems={unusedItems} maxBatch={maxBatch} hasKey={connections.length > 0} />
      <AutoRefresh active={posts.some((post) => post.writing === "writing")} />
      {posts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-muted">No drafts yet.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-5">
          {posts.map((post) => (
            // A finished draft starts fresh, so old text never stays in the form.
            <DraftCard key={`${post.id}:${post.updatedAt}`} post={post} />
          ))}
        </ul>
      )}
      {(page > 1 || hasMore) && (
        <nav aria-label="Draft pages" className="flex items-center gap-4 text-sm">
          {page > 1 && (
            <Link href={`/drafts?page=${page - 1}`} className="py-2 text-accent underline underline-offset-4">
              Newer
            </Link>
          )}
          <span className="text-muted">Page {page}</span>
          {hasMore && (
            <Link href={`/drafts?page=${page + 1}`} className="py-2 text-accent underline underline-offset-4">
              Older
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
