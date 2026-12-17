import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { Notice } from "@/components/ui";
import { getCalendar, getPlan, getSchedule } from "@/lib/server";
import { Calendar } from "./calendar";
import { PlanForm } from "./plan-form";
import { StopPlan } from "./stop-plan";

export const metadata: Metadata = { title: "Plan" };

const linkStyles = "underline underline-offset-4";

export default async function PlanPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month: asked } = await searchParams;
  const data = await getPlan();
  const { plan, settings, review } = data;
  const today = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: settings.timeZone }).format(new Date());
  const month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(asked ?? "") ? asked! : today.slice(0, 7);
  const [entries, { accounts }] = await Promise.all([getCalendar(month), getSchedule()]);
  const showDate = (time: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { ...options, timeZone: settings.timeZone }).format(new Date(time));
  const weekly = settings.weekdays.length * settings.times.length;
  const form = <PlanForm key={JSON.stringify([plan?.endsAt, settings])} {...data} timeZones={Intl.supportedValuesOf("timeZone")} />;

  return (
    <>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="grid min-w-0 flex-1 basis-80 gap-1">
          <h1 className="text-2xl font-semibold">Plan</h1>
          <p className="max-w-prose text-muted">
            {plan
              ? `${weekly} ${weekly === 1 ? "post" : "posts"} a week, ${plan.endsAt ? `until ${showDate(plan.endsAt, { dateStyle: "long" })}` : "until you stop it"}. ${plan.sent} sent so far.`
              : "Choose how often to post. Drafts are then written ahead of time, and you approve them once a week."}
          </p>
          {plan && review.nextAt && (
            <p className="text-muted">
              Your next posts to approve are ready on {showDate(review.nextAt, { weekday: "long", hour: "2-digit", minute: "2-digit" })}.{" "}
              <Link href="/review" className={linkStyles}>
                Change
              </Link>
            </p>
          )}
        </div>
        {plan && <StopPlan />}
      </div>
      <AutoRefresh active={entries.some(({ state, post }) => state === "sending" || (post !== null && post.title === null))} />

      {plan?.problem && (
        <Notice tone="error">
          {plan.problem}{" "}
          <Link href={plan.problem.includes("key") ? "/connections" : "/sources"} className={linkStyles}>
            {plan.problem.includes("key") ? "Open connections" : "Open sources"}
          </Link>
        </Notice>
      )}
      {plan && settings.paused && (
        <Notice tone="error">
          Posting is paused, so nothing goes out.{" "}
          <Link href="/schedule" className={linkStyles}>
            Open schedule
          </Link>
        </Notice>
      )}
      {plan && !review.enabled && (
        <Notice tone="error">
          The weekly review is off, so no posts are prepared for approval.{" "}
          <Link href="/review" className={linkStyles}>
            Switch it on
          </Link>
        </Notice>
      )}
      {plan && accounts.length === 0 && (
        <Notice tone="error">
          There&apos;s no account to post to yet.{" "}
          <Link href="/connections" className={linkStyles}>
            Connect one
          </Link>
        </Notice>
      )}

      {plan ? (
        <>
          <Calendar month={month} today={today} entries={entries} timeZone={settings.timeZone} />
          <details className="rounded-lg border border-line bg-surface p-5">
            <summary className="cursor-pointer text-lg font-semibold">Change the plan</summary>
            <div className="pt-5">{form}</div>
          </details>
        </>
      ) : (
        <>
          <section aria-labelledby="new-heading" className="grid grid-cols-1 gap-5 rounded-lg border border-line bg-surface p-5">
            <h2 id="new-heading" className="text-lg font-semibold">
              Start a plan
            </h2>
            {form}
          </section>
          {entries.length > 0 && <Calendar month={month} today={today} entries={entries} timeZone={settings.timeZone} />}
        </>
      )}
    </>
  );
}
