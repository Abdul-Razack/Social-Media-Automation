import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { DraftCard } from "@/components/draft-card";
import { ApproveAll } from "@/components/review/review-actions";
import { WriteDrafts } from "@/components/review/write-drafts";
import { PastPost } from "@/components/schedule/past-post";
import { PlannedPost } from "@/components/schedule/planned-post";
import { ButtonLink, EmptyState, Notice, PageHeader, Tabs } from "@/components/ui";
import { getConnections, getOpenPosts, getPosts, getReview, getSchedule, getSources, requireUser } from "@/lib/server";

export const metadata: Metadata = { title: "Posts" };

const TABS = ["review", "scheduled", "posted", "skipped"] as const;
type Tab = (typeof TABS)[number];

const listStyles = "divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-card";

export default async function PostsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const tab: Tab = TABS.find((name) => name === query.tab) ?? "review";
  const page = Math.min(Math.max(Math.trunc(Number(query.page)) || 1, 1), 1000);

  const [user, open, schedule, { sources }, connections, review, skipped] = await Promise.all([
    requireUser(),
    getOpenPosts(tab === "review" ? page : 1),
    getSchedule(),
    getSources(),
    getConnections(),
    getReview(),
    tab === "skipped" ? getPosts({ page, status: "skipped" }) : null,
  ]);
  const { settings, accounts, upcoming, past, dryRun } = schedule;
  const zone = settings.timeZone;
  const show = (time: string) =>
    new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zone }).format(
      new Date(time),
    );
  /** What a date and time field needs, in the user's own zone. */
  const toField = (time: string) =>
    new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: zone }).format(new Date(time)).replace(" ", "T");
  const now = Date.now();
  const isDue = (time: string | null) => time !== null && Date.parse(time) <= now;
  const problems = past.filter(({ targets }) => targets.some(({ status }) => status === "failed")).length;
  const isPreparing = review.latest?.status === "preparing";
  const ready = connections.length > 0 && sources.length > 0;
  const hasMore = tab === "review" ? open.hasMore : tab === "skipped" ? Boolean(skipped?.hasMore) : false;
  const tabLink = (name: Tab, to = 1) => {
    const search = new URLSearchParams({ ...(name !== "review" && { tab: name }), ...(to > 1 && { page: String(to) }) });
    return search.size > 0 ? `/posts?${search}` : "/posts";
  };
  const isBusy =
    open.posts.some((post) => post.writing === "writing") ||
    isPreparing ||
    past.some(({ targets }) => targets.some(({ status }) => status === "scheduled" || status === "publishing")) ||
    (!settings.paused && upcoming.some(({ publishAt }) => isDue(publishAt)));

  return (
    <>
      <PageHeader
        title="Posts"
        description="Read and approve your drafts. Approved posts go out by themselves at your posting times."
        actions={<WriteDrafts sources={sources} unusedItems={open.unusedItems} maxBatch={open.maxBatch} hasKey={connections.length > 0} />}
      />
      <AutoRefresh active={isBusy} />

      <Tabs
        label="Show"
        tabs={[
          { href: tabLink("review"), label: "To review", active: tab === "review", count: open.count ?? 0 },
          { href: tabLink("scheduled"), label: "Scheduled", active: tab === "scheduled", count: upcoming.length },
          { href: tabLink("posted"), label: "Posted", active: tab === "posted", count: problems > 0 ? `${problems} failed` : undefined },
          { href: tabLink("skipped"), label: "Skipped", active: tab === "skipped" },
        ]}
      />

      {dryRun && tab !== "review" && <Notice tone="info">Test mode is on. Everything runs as usual, but nothing is really posted.</Notice>}
      {settings.paused && tab !== "posted" && (
        <Notice tone="warning">
          Posting is paused, so approved posts don&apos;t go out. <Link href="/calendar#times">Switch it on</Link>
        </Notice>
      )}

      {tab === "review" && (
        <section aria-label="Posts to review" className="grid gap-5">
          {isPreparing && <Notice tone="info">This week&apos;s posts are being prepared. They appear here by themselves.</Notice>}
          {!isPreparing && review.latest?.problem && <Notice tone="warning">Last weekly review: {review.latest.problem}</Notice>}
          <ApproveAll posts={open.posts} />
          {open.posts.length === 0 ? (
            <EmptyState icon={ready ? "check" : "posts"} title={ready ? "You're all caught up" : "Nothing to review yet"}>
              {!ready
                ? "Drafts appear here once you've added an AI key and a source."
                : review.settings.nextAt
                ? `Your next posts are prepared on ${new Intl.DateTimeFormat("en-GB", { weekday: "long", hour: "2-digit", minute: "2-digit", timeZone: review.settings.timeZone }).format(new Date(review.settings.nextAt))}.`
                : "Write some drafts now, or turn on the weekly review on the Calendar page."}
            </EmptyState>
          ) : (
            <ul className="grid max-w-3xl gap-5">
              {open.posts.map((post) => (
                // A changed post starts fresh, so old text never stays in the form.
                <DraftCard key={`${post.id}:${post.updatedAt}`} post={post} author={user.name} />
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "scheduled" && (
        <section aria-label="Scheduled posts" className="grid gap-4">
          {accounts.length === 0 && (
            <Notice tone="warning">
              There&apos;s no account to post to yet. <Link href="/settings/accounts">Connect one</Link>
            </Notice>
          )}
          {upcoming.length === 0 ? (
            <EmptyState icon="calendar" title="Nothing is scheduled" action={<ButtonLink href="/posts" variant="quiet">Review posts</ButtonLink>}>
              Approved posts appear here with the time they go out.
            </EmptyState>
          ) : (
            <ul className={listStyles}>
              {upcoming.map((post) => (
                <PlannedPost
                  key={`${post.id}:${post.publishAt}`}
                  post={post}
                  when={post.publishAt && (isDue(post.publishAt) && !settings.paused ? "Going out now" : show(post.publishAt))}
                  field={post.publishAt ? toField(post.publishAt) : ""}
                  canPost={accounts.length > 0}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "posted" && (
        <section aria-label="Sent posts" className="grid gap-4">
          {problems > 0 && <Notice tone="error">{problems === 1 ? "1 post had a problem." : `${problems} posts had a problem.`} You can try again below.</Notice>}
          {past.length === 0 ? (
            <EmptyState icon="send" title="Nothing has gone out yet">
              Posts appear here once they&apos;re sent, with a link to each platform.
            </EmptyState>
          ) : (
            <ul className={listStyles}>
              {past.map(({ post, targets }) => (
                <PastPost
                  key={post.id}
                  post={post}
                  when={post.publishAt ? show(post.publishAt) : ""}
                  targets={targets.map((target) => ({ ...target, nextTry: show(target.nextTryAt) }))}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "skipped" &&
        (skipped && skipped.posts.length > 0 ? (
          <ul aria-label="Skipped posts" className="grid max-w-3xl gap-5">
            {skipped.posts.map((post) => (
              <DraftCard key={`${post.id}:${post.updatedAt}`} post={post} author={user.name} />
            ))}
          </ul>
        ) : (
          <EmptyState icon="posts" title="Nothing was skipped">
            Posts you skip wait here, so you can bring them back.
          </EmptyState>
        ))}

      {(page > 1 || hasMore) && (
        <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
          {page > 1 && (
            <ButtonLink href={tabLink(tab, page - 1)} variant="quiet" size="sm" icon="chevronLeft">
              Newer
            </ButtonLink>
          )}
          <span className="text-muted">Page {page}</span>
          {hasMore && (
            <ButtonLink href={tabLink(tab, page + 1)} variant="quiet" size="sm">
              Older
            </ButtonLink>
          )}
        </nav>
      )}
    </>
  );
}
