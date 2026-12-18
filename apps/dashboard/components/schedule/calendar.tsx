import Link from "next/link";
import { Icon } from "@/components/icons";
import type { CalendarEntry } from "@/lib/server";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_MS = 86_400_000;

const states: Record<CalendarEntry["state"], { label: string; href: string; style: string }> = {
  posted: { label: "Posted", href: "/posts?tab=posted", style: "border-success/30 bg-success-soft text-success" },
  sending: { label: "Going out", href: "/posts?tab=scheduled", style: "border-accent/30 bg-accent-soft text-accent" },
  problem: { label: "Problem", href: "/posts?tab=posted", style: "border-danger/30 bg-danger-soft text-danger" },
  planned: { label: "Scheduled", href: "/posts?tab=scheduled", style: "border-accent/30 bg-accent-soft text-accent" },
  waiting: { label: "Needs approval", href: "/posts", style: "border-warning/30 bg-warning-soft text-warning" },
  draft: { label: "Draft", href: "/posts", style: "border-line bg-subtle text-ink" },
  empty: { label: "Nothing yet", href: "/posts", style: "border-dashed border-line text-muted" },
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
  const navStyles = "grid size-9 place-items-center rounded-lg border border-line bg-surface text-muted shadow-card hover:text-ink";
  const nothing = days.every((day) => !day.inMonth || day.entries.length === 0);

  return (
    <section aria-labelledby="calendar-heading" className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="calendar-heading" className="mr-auto text-lg font-semibold">
          {name.format(first)}
        </h2>
        {monthOf(new Date(`${today}T00:00:00Z`)) !== month && (
          <Link href="/calendar" className="rounded-lg px-3 py-2 text-sm font-medium text-accent hover:bg-accent-soft">
            Today
          </Link>
        )}
        <Link href={`/calendar?month=${monthOf(before)}`} className={navStyles} aria-label={`Show ${name.format(before)}`}>
          <Icon name="chevronLeft" />
        </Link>
        <Link href={`/calendar?month=${monthOf(next)}`} className={navStyles} aria-label={`Show ${name.format(next)}`}>
          <Icon name="chevronRight" />
        </Link>
      </div>
      {nothing && <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-muted sm:hidden">Nothing this month.</p>}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card max-sm:empty:hidden">
        <div aria-hidden className="hidden grid-cols-7 border-b border-line bg-subtle/60 text-xs font-medium tracking-wide text-muted uppercase sm:grid">
          {weekdays.map((day) => (
            <span key={day} className="px-3 py-2.5">
              {day}
            </span>
          ))}
        </div>
        <ol className="grid grid-cols-1 gap-px bg-line sm:grid-cols-7">
          {days.map(({ id, date, inMonth, entries }) => (
            <li
              key={id}
              className={`min-w-0 content-start gap-1.5 bg-surface p-3 sm:grid sm:min-h-28 sm:p-2 ${entries.length > 0 && inMonth ? "grid" : "hidden"} ${inMonth ? "" : "sm:bg-subtle/50 sm:opacity-60"}`}
            >
              <time
                dateTime={id}
                className={`text-sm ${id === today ? "grid size-7 place-items-center rounded-full bg-accent font-semibold text-on-accent max-sm:w-auto max-sm:px-2" : "px-1 text-muted"}`}
              >
                <span className="sm:hidden">{fullDay.format(date)}</span>
                <span className="max-sm:hidden">{date.getUTCDate()}</span>
                {id === today && <span className="sr-only"> (today)</span>}
              </time>
              {entries.map(({ at, state, post }) => {
                const { label, href, style } = states[state];
                return (
                  <Link
                    key={at + (post?.id ?? "")}
                    href={href}
                    title={post?.title ?? undefined}
                    className={`grid min-w-0 rounded-md border px-2 py-1.5 text-xs transition-shadow hover:shadow-card ${style}`}
                  >
                    <span className="font-semibold">
                      {timeOf.format(new Date(at))} <span className="font-medium sm:block">{label}</span>
                    </span>
                    {post && <span className="truncate opacity-80">{post.title ?? "Being written"}</span>}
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
