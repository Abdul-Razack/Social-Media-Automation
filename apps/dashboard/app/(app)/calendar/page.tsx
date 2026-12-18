import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { PrepareNow } from "@/components/review/review-actions";
import { ReviewSettingsForm } from "@/components/review/review-settings";
import { Calendar } from "@/components/schedule/calendar";
import { PlanForm } from "@/components/schedule/plan-form";
import { PostingTimes } from "@/components/schedule/posting-times";
import { StopPlan } from "@/components/schedule/stop-plan";
import { Badge, Card, Notice, PageHeader } from "@/components/ui";
import { getCalendar, getPlan, getReview, getSchedule } from "@/lib/server";

export const metadata: Metadata = { title: "Calendar" };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month: asked } = await searchParams;
  const data = await getPlan();
  const { plan, settings, limits } = data;
  const today = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: settings.timeZone }).format(new Date());
  const month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(asked ?? "") ? asked! : today.slice(0, 7);
  const [entries, schedule, review] = await Promise.all([getCalendar(month), getSchedule(), getReview()]);
  const timeZones = Intl.supportedValuesOf("timeZone");
  const showDate = (time: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { ...options, timeZone: settings.timeZone }).format(new Date(time));
  const weekly = settings.weekdays.length * settings.times.length;
  const isPreparing = review.latest?.status === "preparing";

  return (
    <>
      <PageHeader
        title="Calendar"
        description={
          plan
            ? `Autopilot fills ${weekly} ${weekly === 1 ? "slot" : "slots"} a week, ${plan.endsAt ? `until ${showDate(plan.endsAt, { dateStyle: "long" })}` : "until you turn it off"}. ${plan.sent} sent so far.`
            : "See what goes out when, and choose your posting times."
        }
      />
      <AutoRefresh active={isPreparing || entries.some(({ state, post }) => state === "sending" || (post !== null && post.title === null))} />

      {plan?.problem && (
        <Notice tone="error">
          {plan.problem}{" "}
          <Link href={plan.problem.includes("key") ? "/settings/ai" : "/sources"}>
            {plan.problem.includes("key") ? "Check your AI keys" : "Open sources"}
          </Link>
        </Notice>
      )}
      {settings.paused && <Notice tone="warning">Posting is paused, so nothing goes out. Switch it on under Posting times.</Notice>}
      {plan && !review.settings.enabled && (
        <Notice tone="warning">The weekly review is off, so no posts are prepared for approval. Switch it on under Weekly review.</Notice>
      )}
      {schedule.accounts.length === 0 && (
        <Notice tone="warning">
          There&apos;s no account to post to yet. <Link href="/settings/accounts">Connect one</Link>
        </Notice>
      )}

      <Calendar month={month} today={today} entries={entries} timeZone={settings.timeZone} />

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card id="times" icon="clock" title="Posting times" description="When approved posts go out. Autopilot and the calendar use these too.">
          <PostingTimes
            // Fresh values after saving, for example when a time was listed twice.
            key={JSON.stringify(settings)}
            settings={settings}
            maxTimes={limits.maxTimes}
            timeZones={timeZones}
          />
        </Card>

        <div className="grid gap-6">
          <Card
            id="autopilot"
            icon="bolt"
            title={
              <span className="flex items-center gap-2">
                Autopilot <Badge tone={plan ? "success" : "neutral"} dot>{plan ? "On" : "Off"}</Badge>
              </span>
            }
            description="Writes drafts ahead of time so every posting time has a post. You still approve each one."
            action={plan && <StopPlan />}
          >
            <PlanForm key={JSON.stringify([plan, settings])} plan={plan} settings={settings} limits={limits} />
          </Card>

          <Card
            id="review"
            icon="check"
            title="Weekly review"
            description={
              review.settings.nextAt
                ? `Next one: ${showDate(review.settings.nextAt, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}. Nothing is posted without your approval.`
                : "Once a week, posts are gathered for you to approve in one go."
            }
          >
            <ReviewSettingsForm settings={review.settings} maxPosts={review.maxPosts} hasPlan={review.hasPlan} timeZones={timeZones} />
            <div className="border-t border-line pt-5">
              <PrepareNow isPreparing={isPreparing} />
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
