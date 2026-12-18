import Link from "next/link";
import { Icon } from "@/components/icons";
import { WriteDrafts } from "@/components/review/write-drafts";
import { Badge, ButtonLink, Card, Notice, PageHeader, Stat } from "@/components/ui";
import { getAccounts, getConnections, getOpenPosts, getPlan, getPreferences, getReview, getSchedule, getSources, requireUser } from "@/lib/server";

function greeting(timeZone: string) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone }).format(new Date()));
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

export default async function HomePage() {
  const [user, keys, { sources }, style, open, review, social, schedule, { plan }] = await Promise.all([
    requireUser(),
    getConnections(),
    getSources(),
    getPreferences(),
    getOpenPosts(),
    getReview(),
    getAccounts(),
    getSchedule(),
    getPlan(),
  ]);
  const zone = schedule.settings.timeZone;
  const show = (time: string, options: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) =>
    new Intl.DateTimeFormat("en-GB", { ...options, timeZone: zone }).format(new Date(time));

  const setup = [
    { id: "ai", label: "Add an AI key", done: keys.length > 0 },
    { id: "sources", label: "Add a source", done: sources.length > 0 },
    { id: "accounts", label: "Connect a social account", done: social.connections.length > 0 },
  ];
  const setupDone = setup.filter(({ done }) => done).length;
  const nextSetup = setup.find(({ done }) => !done);

  const failedPosts = schedule.past.filter(({ targets }) => targets.some(({ status }) => status === "failed")).length;
  const brokenAccounts = social.connections.filter(({ problem }) => problem).length;
  const brokenKeys = keys.length > 0 && keys.every(({ status, problem }) => status === "failed" || problem);
  const brokenSources = sources.filter(({ active, problem }) => active && problem).length;
  const alerts = [
    plan?.problem && { text: plan.problem, href: plan.problem.includes("key") ? "/settings/ai" : "/sources", action: "Fix it" },
    failedPosts > 0 && { text: `${failedPosts} ${failedPosts === 1 ? "post" : "posts"} didn't go out.`, href: "/posts?tab=posted", action: "See why" },
    brokenAccounts > 0 && { text: "One of your social accounts needs attention.", href: "/settings/accounts", action: "Check it" },
    brokenKeys && { text: "None of your AI keys is working, so no drafts can be written.", href: "/settings/ai", action: "Check keys" },
    brokenSources > 0 && { text: `${brokenSources} ${brokenSources === 1 ? "source is" : "sources are"} having trouble.`, href: "/sources", action: "Open sources" },
    schedule.settings.paused && { text: "Posting is paused, so approved posts don't go out.", href: "/calendar#times", action: "Switch on" },
  ].filter((alert): alert is { text: string; href: string; action: string } => Boolean(alert));

  const posted = schedule.past.filter(({ targets }) => targets.some(({ status, wasTest }) => status === "published" && !wasTest)).length;
  const itemCount = sources.reduce((total, source) => total + source.itemCount, 0);
  const weekly = schedule.settings.weekdays.length * schedule.settings.times.length;

  return (
    <>
      <PageHeader
        title={`${greeting(user.timeZone)}, ${user.name.split(" ")[0]}`}
        description={
          open.count
            ? `${open.count} ${open.posts.length === 1 ? "post is" : "posts are"} waiting for your approval.`
            : schedule.upcoming.length > 0
              ? `You're all caught up. ${schedule.upcoming.length} ${schedule.upcoming.length === 1 ? "post is" : "posts are"} scheduled.`
              : "Here's what's happening with your posts."
        }
        actions={keys.length > 0 && sources.length > 0 && <WriteDrafts sources={sources} unusedItems={open.unusedItems} maxBatch={open.maxBatch} hasKey />}
      />

      {nextSetup && (
        <section
          aria-labelledby="setup-heading"
          className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-accent to-violet-700 p-6 text-white shadow-lift sm:p-8"
        >
          <div aria-hidden className="absolute -top-16 -right-16 size-64 rounded-full bg-white/10" />
          <div className="relative grid gap-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
            <div className="grid gap-2">
              <p className="text-sm font-medium text-white/75">
                {setupDone} of {setup.length} done
              </p>
              <h2 id="setup-heading" className="text-2xl font-semibold tracking-tight">
                Let&apos;s get your first posts out
              </h2>
              <ul className="flex flex-wrap gap-x-5 gap-y-2 pt-1 text-sm">
                {setup.map(({ id, label, done }) => (
                  <li key={id} className={`flex items-center gap-2 ${done ? "text-white/70 line-through" : ""}`}>
                    <span className={`grid size-5 place-items-center rounded-full ${done ? "bg-white text-accent" : "border border-white/60"}`}>
                      {done && <Icon name="check" className="size-3" />}
                    </span>
                    {label}
                  </li>
                ))}
              </ul>
              <div aria-hidden className="mt-2 h-1.5 max-w-md overflow-hidden rounded-full bg-white/20">
                <div className="h-full rounded-full bg-white" style={{ width: `${(setupDone / setup.length) * 100}%` }} />
              </div>
            </div>
            <Link
              href={`/setup?step=${nextSetup.id}`}
              className="inline-flex w-fit items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-accent shadow-card hover:bg-white/90"
            >
              {setupDone === 0 ? "Start setup" : "Continue setup"} <Icon name="arrowRight" />
            </Link>
          </div>
        </section>
      )}

      {alerts.length > 0 && (
        <div className="grid gap-2">
          {alerts.map((alert) => (
            <Notice key={alert.text} tone="error">
              {alert.text} <Link href={alert.href}>{alert.action}</Link>
            </Notice>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="To review" value={open.count ?? 0} hint="Read and approve" href="/posts" icon="posts" tone={open.count ? "accent" : "neutral"} />
        <Stat label="Scheduled" value={schedule.upcoming.length} hint="Going out next" href="/posts?tab=scheduled" icon="calendar" />
        <Stat
          label="Posted"
          value={posted}
          hint={failedPosts > 0 ? `${failedPosts} had a problem` : "Sent to your accounts"}
          href="/posts?tab=posted"
          icon="send"
          tone={failedPosts > 0 ? "danger" : "neutral"}
        />
        <Stat label="Ideas" value={open.unusedItems} hint={`Unused, of ${itemCount} from your sources`} href="/sources" icon="sources" />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card
          icon="clock"
          title="Up next"
          description={schedule.accounts.length > 0 ? `Going to ${new Intl.ListFormat("en").format(schedule.accounts.map(({ name }) => name))}` : "Approved posts, in the order they go out"}
          action={<ButtonLink href="/calendar" variant="quiet" size="sm">Calendar</ButtonLink>}
        >
          {schedule.upcoming.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
              Nothing is scheduled. {open.count ? <Link href="/posts" className="font-medium text-accent hover:underline">Approve some posts</Link> : "Approved posts show up here."}
            </p>
          ) : (
            <ol className="grid gap-1">
              {schedule.upcoming.slice(0, 5).map((post) => (
                <li key={post.id}>
                  <Link href="/posts?tab=scheduled" className="flex items-center gap-4 rounded-xl px-3 py-2.5 hover:bg-subtle">
                    <span className="grid w-14 shrink-0 justify-items-center rounded-lg border border-line bg-surface py-1 text-center">
                      {post.publishAt ? (
                        <>
                          <span className="text-[0.65rem] font-semibold tracking-wide text-accent uppercase">{show(post.publishAt, { weekday: "short" })}</span>
                          <span className="text-lg leading-tight font-semibold">{show(post.publishAt, { day: "numeric" })}</span>
                        </>
                      ) : (
                        <Icon name="clock" className="my-2 size-5 text-muted" />
                      )}
                    </span>
                    <span className="grid min-w-0 gap-0.5">
                      <span className="truncate text-sm font-medium">{post.hook || post.body}</span>
                      <span className="text-xs text-muted">{post.publishAt ? show(post.publishAt, { hour: "2-digit", minute: "2-digit" }) : "Waiting for an account"}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <div className="grid gap-6">
          <Card
            icon="bolt"
            title={
              <span className="flex items-center gap-2">
                Autopilot <Badge tone={plan ? "success" : "neutral"} dot>{plan ? "On" : "Off"}</Badge>
              </span>
            }
            description={
              plan
                ? `${weekly} ${weekly === 1 ? "post" : "posts"} a week${plan.endsAt ? `, until ${show(plan.endsAt, { day: "numeric", month: "long" })}` : ""}. ${plan.sent} sent so far.`
                : "Drafts are written ahead of time for every posting time. You still approve each one."
            }
          >
            <ButtonLink href="/calendar#autopilot" variant="quiet" size="sm" className="w-fit">
              {plan ? "Change it" : "Turn it on"}
            </ButtonLink>
          </Card>
          <Card
            icon="check"
            title="Weekly review"
            description={
              review.settings.enabled && review.settings.nextAt
                ? `Next: ${show(review.settings.nextAt, { weekday: "long", hour: "2-digit", minute: "2-digit" })}`
                : "Get your posts gathered for approval once a week."
            }
          >
            <ButtonLink href="/calendar#review" variant="quiet" size="sm" className="w-fit">
              {review.settings.enabled ? "Change it" : "Set it up"}
            </ButtonLink>
          </Card>
          {!style.saved && (
            <Card icon="pen" title="Sound like yourself" description="Tell the AI about you and paste a few of your posts.">
              <ButtonLink href="/settings/style" variant="quiet" size="sm" className="w-fit">
                Set your style
              </ButtonLink>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
