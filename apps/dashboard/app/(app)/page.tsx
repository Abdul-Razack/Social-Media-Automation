import Link from "next/link";
import { getAccounts, getConnections, getPlan, getPosts, getPreferences, getReview, getSchedule, getSources, requireUser } from "@/lib/server";

export default async function OverviewPage() {
  const [user, connections, { sources }, style, { posts, unusedItems }, review, waiting, social, schedule, { plan }] = await Promise.all([
    requireUser(),
    getConnections(),
    getSources(),
    getPreferences(),
    getPosts(),
    getReview(),
    getPosts({ status: "awaiting_approval" }),
    getAccounts(),
    getSchedule(),
    getPlan(),
  ]);
  const working = connections.filter((connection) => connection.status === "working").length;
  const keyStatus =
    connections.length === 0
      ? "Writes your drafts"
      : working === 0
        ? "Saved, but not working yet"
        : working === 1
          ? "Working. Add a second key as a backup"
          : "Working, with a backup";

  const itemCount = sources.reduce((total, source) => total + source.itemCount, 0);
  const broken = social.connections.filter(({ problem }) => problem).length;
  const failed = schedule.past.filter(({ targets }) => targets.some(({ status }) => status === "failed")).length;
  const steps = [
    {
      title: "Add your AI key",
      status: keyStatus,
      href: "/connections",
      action: connections.length > 0 ? "View connections" : "Add a key",
    },
    {
      title: "Add your sources",
      status:
        sources.length === 0
          ? "GitHub repos, blogs and web pages to post about"
          : `${sources.length} added, with ${itemCount} ${itemCount === 1 ? "item" : "items"} to post about`,
      href: "/sources",
      action: sources.length > 0 ? "View sources" : "Add a source",
    },
    {
      title: "Set your writing style",
      status: style.saved ? "Saved" : "Optional, but posts sound more like you",
      href: "/style",
      action: style.saved ? "Change it" : "Set it",
    },
    {
      title: "Write your drafts",
      status:
        posts.length > 0
          ? "Read, edit and improve them"
          : unusedItems > 0
            ? `${unusedItems} ${unusedItems === 1 ? "item is" : "items are"} ready to write about`
            : "Needs an AI key and a source",
      href: "/drafts",
      action: posts.length > 0 ? "View drafts" : "Write drafts",
    },
    {
      title: "Make a plan",
      status: !plan ? "How often to post, and about what" : (plan.problem ?? "Running"),
      href: "/plan",
      action: plan ? "View plan" : "Start one",
    },
    {
      title: "Approve your week",
      status:
        waiting.posts.length > 0
          ? `${waiting.posts.length}${waiting.hasMore ? "+" : ""} waiting for you`
          : review.settings.enabled
            ? "Posts are prepared for you every week"
            : "Let the app prepare posts every week",
      href: "/review",
      action: waiting.posts.length > 0 ? "Review posts" : review.settings.enabled ? "View review" : "Set it up",
    },
    {
      title: "Connect your social accounts",
      status:
        broken > 0
          ? "One of your accounts has a problem"
          : schedule.accounts.length > 0
            ? `Posting to ${new Intl.ListFormat("en").format(schedule.accounts.map(({ name }) => name))}`
            : "LinkedIn, Instagram, Facebook and YouTube",
      href: "/connections#accounts-heading",
      action: social.connections.length > 0 ? "View accounts" : "Connect one",
    },
    {
      title: "Let them go out",
      status:
        failed > 0
          ? `${failed} ${failed === 1 ? "post" : "posts"} had a problem`
          : schedule.settings.paused
            ? "Paused"
            : schedule.upcoming.length > 0
              ? `${schedule.upcoming.length} planned`
              : "Approved posts are sent at the times you choose",
      href: "/schedule",
      action: "View schedule",
    },
  ];

  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Welcome, {user.name}</h1>
        <p className="text-muted">Get set up, and your posts will start here.</p>
      </div>
      <ol className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {steps.map(({ title, status, href, action }) => (
          <li key={href} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4">
            <span className="font-medium">{title}</span>
            <span className="text-sm text-muted">{status}</span>
            <Link href={href} className="ml-auto text-sm text-accent underline underline-offset-4">
              {action}
            </Link>
          </li>
        ))}
      </ol>
    </>
  );
}
