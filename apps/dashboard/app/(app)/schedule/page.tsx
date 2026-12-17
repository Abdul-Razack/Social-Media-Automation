import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { Notice } from "@/components/ui";
import { getSchedule } from "@/lib/server";
import { PastPost } from "./past-post";
import { PlannedPost } from "./planned-post";
import { PostingTimes } from "./posting-times";

export const metadata: Metadata = { title: "Schedule" };

const emptyStyles = "rounded-lg border border-dashed border-line px-4 py-6 text-muted";

export default async function SchedulePage() {
  const { settings, maxTimes, accounts, upcoming, past, dryRun } = await getSchedule();
  const show = (time: string) =>
    new Intl.DateTimeFormat("en-GB", {
      weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: settings.timeZone,
    }).format(new Date(time));
  /** What a date and time field needs, in the user's own zone. */
  const toField = (time: string) =>
    new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: settings.timeZone })
      .format(new Date(time))
      .replace(" ", "T");
  const now = Date.now();
  const isDue = (time: string | null) => time !== null && Date.parse(time) <= now;
  const isBusy =
    past.some(({ targets }) => targets.some(({ status }) => status === "scheduled" || status === "publishing")) ||
    (!settings.paused && upcoming.some(({ publishAt }) => isDue(publishAt)));
  const problems = past.filter(({ targets }) => targets.some(({ status }) => status === "failed")).length;

  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Schedule</h1>
        <p className="max-w-prose text-muted">
          {accounts.length > 0
            ? `Approved posts go out by themselves to ${new Intl.ListFormat("en").format(accounts.map(({ name }) => name))}.`
            : "Approved posts go out by themselves, once there's an account to post to."}
        </p>
      </div>
      <AutoRefresh active={isBusy} />
      {dryRun && <Notice tone="info">Test mode is on. Everything runs as usual, but nothing is really posted.</Notice>}
      {settings.paused && <Notice tone="error">Posting is paused. Nothing goes out until you switch it on below.</Notice>}
      {problems > 0 && (
        <Notice tone="error">{problems === 1 ? "1 post had a problem." : `${problems} posts had a problem.`} See the details below.</Notice>
      )}

      <section aria-labelledby="planned-heading" className="grid grid-cols-1 gap-3">
        <h2 id="planned-heading" className="text-lg font-semibold">
          Coming up
        </h2>
        {accounts.length === 0 && (
          <p className={emptyStyles}>
            There&apos;s no account to post to yet.{" "}
            <Link href="/connections" className="text-accent underline underline-offset-4">
              Connect one
            </Link>
          </p>
        )}
        {upcoming.length > 0 ? (
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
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
        ) : (
          accounts.length > 0 && (
            <p className={emptyStyles}>
              Nothing is planned.{" "}
              <Link href="/review" className="text-accent underline underline-offset-4">
                Approve some posts
              </Link>
            </p>
          )
        )}
      </section>

      <PostingTimes
        // Fresh values after saving, for example when a time was listed twice.
        key={JSON.stringify(settings)}
        settings={settings}
        maxTimes={maxTimes}
        timeZones={Intl.supportedValuesOf("timeZone")}
      />

      {past.length > 0 && (
        <section aria-labelledby="past-heading" className="grid grid-cols-1 gap-3">
          <h2 id="past-heading" className="text-lg font-semibold">
            Sent
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {past.map(({ post, targets }) => (
              <PastPost
                key={post.id}
                post={post}
                when={post.publishAt ? show(post.publishAt) : ""}
                targets={targets.map((target) => ({ ...target, nextTry: show(target.nextTryAt) }))}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
