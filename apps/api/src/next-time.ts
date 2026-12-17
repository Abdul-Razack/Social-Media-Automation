/** The date and time a clock on the wall shows in a time zone. */
function wallClock(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23",
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    }).formatToParts(date).map(({ type, value }) => [type, Number(value)]),
  ) as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>;
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** Turns a wall clock time into a real moment. Follows changes to and from summer time. */
function toMoment(wall: number, timeZone: string) {
  let moment = wall;
  // The offset depends on the answer, so a second pass corrects days when the clock changes.
  for (let pass = 0; pass < 2; pass++) moment = wall - (wallClock(new Date(moment), timeZone) - moment);
  return new Date(moment);
}

export interface WeeklyTimes {
  /** 0 is Sunday. At least one. */
  weekdays: number[];
  /** Such as 09:00. At least one. */
  times: string[];
  timeZone: string;
}

/** Every moment after `now` that is one of these days and times for the user, in order. It never ends. */
export function* upcomingTimes(now: Date, { weekdays, times, timeZone }: WeeklyTimes) {
  const today = new Date(wallClock(now, timeZone));
  for (let days = 0; ; days++) {
    const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days);
    if (!weekdays.includes(new Date(midnight).getUTCDay())) continue;
    for (const time of [...times].sort()) {
      const [hour, minute] = time.split(":").map(Number) as [number, number];
      const moment = toMoment(midnight + (hour * 60 + minute) * 60_000, timeZone);
      if (moment > now) yield moment;
    }
  }
}

/** The next time it's this weekday and time for the user, always after `now`. */
export const nextWeekly = (now: Date, { weekday, time, timeZone }: { weekday: number; time: string; timeZone: string }) =>
  upcomingTimes(now, { weekdays: [weekday], times: [time], timeZone }).next().value as Date;

/** Reads what a date and time field sends, such as 2026-12-20T09:00, as the user's local time. */
export function fromLocal(value: string, timeZone: string) {
  const wall = Date.parse(`${value}:00Z`);
  return Number.isNaN(wall) ? null : toMoment(wall, timeZone);
}

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
