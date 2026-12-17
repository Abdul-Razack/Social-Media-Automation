import Link from "next/link";
import type { CalendarEntry } from "@/lib/server";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_MS = 86_400_000;

const states: Record<CalendarEntry["state"], { label: string; href: string; style: string }> = {
  posted: { label: "Posted", href: "/schedule#past-heading", style: "border-accent bg-accent-soft" },
  sending: { label: "Going out", href: "/schedule", style: "border-accent bg-accent-soft" },
  problem: { label: "Problem", href: "/schedule#past-heading", style: "border-danger bg-danger-soft text-danger" },
  planned: { label: "Approved", href: "/schedule", style: "border-accent" },
  waiting: { label: "Needs approval", href: "/review", style: "border-line bg-canvas" },
  draft: { label: "Draft", href: "/drafts", style: "border-line bg-canvas" },
  empty: { label: "Nothing yet", href: "/drafts", style: "border-dashed border-line text-muted" },
};

const monthOf = (date: Date) => date.toISOString().slice(0, 7);

/** One month. On a phone it becomes a list of the days that have something. */
export function Calendar({ month, today, entries, timeZone }: { month: string; today: string; entries: CalendarEntry[]; timeZone: string }) {
  // Plain dates are handled in UTC, so no time zone can move them to another day.
  const first = new Date(`${month}-01T00:00:00Z`);
  const start = new Date(first.getTime() - ((first.getUTCDay() + 6) % 7) * DAY_MS);
  const next = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1));
  const weeks = Math.ceil((next.getTime() - start.getTime()) / (7 * DAY_MS));
  const dayOf = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone });
  const timeOf = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  const name = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const fullDay = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const before = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - 1, 1));
  const days = Array.from({ length: weeks * 7 }, (_, index) => {
    const date = new Date(start.getTime() + index * DAY_MS);
    const id = date.toISOString().slice(0, 10);
    return { id, date, inMonth: monthOf(date) === month, entries: entries.filter(({ at }) => dayOf.format(new Date(at)) === id) };
  });
  const linkStyles = "py-2 text-sm text-accent underline underline-offset-4";
  const nothing = days.every((day) => !day.inMonth || day.entries.length === 0);

  return (
    <section aria-labelledby="calendar-heading" className="grid grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center gap-x-5">
        <h2 id="calendar-heading" className="mr-auto text-lg font-semibold">
          {name.format(first)}
        </h2>
        <Link href={`/plan?month=${monthOf(before)}`} className={linkStyles} aria-label={`Show ${name.format(before)}`}>
          Earlier
        </Link>
        <Link href={`/plan?month=${monthOf(next)}`} className={linkStyles} aria-label={`Show ${name.format(next)}`}>
          Later
        </Link>
      </div>
      {nothing && <p className="rounded-lg border border-dashed border-line px-4 py-6 text-muted sm:hidden">Nothing this month.</p>}
      <div className="overflow-hidden rounded-lg border border-line bg-surface max-sm:empty:hidden">
        <div aria-hidden className="hidden grid-cols-7 border-b border-line text-sm text-muted sm:grid">
          {weekdays.map((day) => (
            <span key={day} className="px-2 py-2">
              {day}
            </span>
          ))}
        </div>
        <ol className="grid grid-cols-1 gap-px bg-line sm:grid-cols-7">
          {days.map(({ id, date, inMonth, entries }) => (
            <li
              key={id}
              className={`min-w-0 content-start gap-1.5 bg-surface p-3 sm:grid sm:min-h-24 sm:p-2 ${entries.length > 0 && inMonth ? "grid" : "hidden"} ${inMonth ? "" : "sm:opacity-50"}`}
            >
              <time dateTime={id} className={`text-sm ${id === today ? "font-semibold text-accent" : "text-muted"}`}>
                <span className="sm:hidden">{fullDay.format(date)}</span>
                <span className="max-sm:hidden">{date.getUTCDate()}</span>
                {id === today && <span className="sr-only"> (today)</span>}
              </time>
              {entries.map(({ at, state, post }) => {
                const { label, href, style } = states[state];
                return (
                  <Link key={at + (post?.id ?? "")} href={href} title={post?.title ?? undefined} className={`grid min-w-0 rounded-md border px-2 py-1.5 text-xs ${style}`}>
                    <span>
                      {timeOf.format(new Date(at))} <span className="sm:block">{label}</span>
                    </span>
                    {post && <span className="truncate">{post.title ?? "Being written"}</span>}
                  </Link>
                );
              })}
            </li>
          ))}
        </ol>
      </div>
      <p className="max-w-prose text-xs text-muted">
        Drafts and posts that need approval are shown where they go if you approve them in order. The exact time is set when you approve.
      </p>
    </section>
  );
}
