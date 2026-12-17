import type { Metadata } from "next";
import { AutoRefresh } from "@/components/auto-refresh";
import { DraftCard } from "@/components/draft-card";
import { Notice } from "@/components/ui";
import { getPosts, getReview } from "@/lib/server";
import { ReviewActions } from "./review-actions";
import { ReviewSettingsForm } from "./review-settings";
import { TelegramLink } from "./telegram-link";

export const metadata: Metadata = { title: "Review" };

export default async function ReviewPage() {
  const [{ settings, latest, maxPosts, hasPlan, telegram }, { posts, hasMore }] = await Promise.all([
    getReview(),
    getPosts({ status: "awaiting_approval" }),
  ]);
  const isPreparing = latest?.status === "preparing";
  const nextTime =
    settings.nextAt &&
    new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "short", timeZone: settings.timeZone }).format(
      new Date(settings.nextAt),
    );

  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Review</h1>
        <p className="max-w-prose text-muted">
          {nextTime
            ? `Your next posts are prepared on ${nextTime}. Nothing is ever posted without your approval.`
            : "Choose a day below, and posts are prepared for you every week. Nothing is ever posted without your approval."}
        </p>
      </div>
      <ReviewActions posts={posts} isPreparing={isPreparing} />
      <AutoRefresh active={isPreparing || posts.some((post) => post.writing === "writing")} />
      {!isPreparing && latest?.problem && <Notice tone="info">Last time: {latest.problem}</Notice>}
      {posts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-muted">
          {isPreparing ? "Your posts are being prepared. They'll appear here by themselves." : "Nothing is waiting for you."}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-5">
          {posts.map((post) => (
            // A changed post starts fresh, so old text never stays in the form.
            <DraftCard key={`${post.id}:${post.updatedAt}`} post={post} />
          ))}
        </ul>
      )}
      {hasMore && <p className="text-sm text-muted">More posts appear here as you decide on these.</p>}
      <ReviewSettingsForm settings={settings} maxPosts={maxPosts} hasPlan={hasPlan} timeZones={Intl.supportedValuesOf("timeZone")} />
      <TelegramLink {...telegram} />
    </>
  );
}
