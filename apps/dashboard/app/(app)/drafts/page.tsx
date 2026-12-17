import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { DraftCard } from "@/components/draft-card";
import { getConnections, getPosts, getSources, requireUser, type PostStatus } from "@/lib/server";
import { WriteDrafts } from "./write-drafts";

const tabs: { status: PostStatus; label: string; empty: string }[] = [
  { status: "draft", label: "Drafts", empty: "No drafts yet." },
  { status: "approved", label: "Approved", empty: "Nothing is approved yet." },
  { status: "skipped", label: "Skipped", empty: "Nothing was skipped." },
];

export const metadata: Metadata = { title: "Drafts" };

export default async function DraftsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const page = Math.min(Math.max(Math.trunc(Number(query.page)) || 1, 1), 1000);
  const tab = tabs.find(({ status }) => status === query.show) ?? tabs[0]!;
  const pageLink = (to: number) =>
    `/drafts?${new URLSearchParams({ ...(tab !== tabs[0] && { show: tab.status }), page: String(to) })}`;
  const [user, { posts, hasMore, unusedItems, maxBatch }, { sources }, connections] = await Promise.all([
    requireUser(),
    getPosts({ page, status: tab.status }),
    getSources(),
    getConnections(),
  ]);

  const timeOf = (publishAt: string) =>
    new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "short", timeZone: user.timeZone }).format(new Date(publishAt));

  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Drafts</h1>
        <p className="max-w-prose text-muted">
          Each draft comes with a quote card and a short video. Approved posts go out at the times on your Schedule page.
        </p>
      </div>
      <WriteDrafts sources={sources} unusedItems={unusedItems} maxBatch={maxBatch} hasKey={connections.length > 0} />
      <nav aria-label="Show" className="flex gap-1 border-b border-line">
        {tabs.map(({ status, label }) => (
          <Link
            key={status}
            href={status === "draft" ? "/drafts" : `/drafts?show=${status}`}
            aria-current={status === tab.status ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${status === tab.status ? "border-accent font-medium" : "border-transparent text-muted hover:text-ink"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      <AutoRefresh active={posts.some((post) => post.writing === "writing")} />
      {posts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-muted">{tab.empty}</p>
      ) : (
        <ul className="grid grid-cols-1 gap-5">
          {posts.map((post) => (
            // A finished draft starts fresh, so old text never stays in the form.
            <DraftCard key={`${post.id}:${post.updatedAt}`} post={post} time={post.publishAt ? timeOf(post.publishAt) : undefined} />
          ))}
        </ul>
      )}
      {(page > 1 || hasMore) && (
        <nav aria-label="Draft pages" className="flex items-center gap-4 text-sm">
          {page > 1 && (
            <Link href={pageLink(page - 1)} className="py-2 text-accent underline underline-offset-4">
              Newer
            </Link>
          )}
          <span className="text-muted">Page {page}</span>
          {hasMore && (
            <Link href={pageLink(page + 1)} className="py-2 text-accent underline underline-offset-4">
              Older
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
