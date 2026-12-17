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

/** The next time it's this weekday and time for the user, always after `now`. */
export function nextWeekly(now: Date, { weekday, time, timeZone }: { weekday: number; time: string; timeZone: string }) {
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  const today = new Date(wallClock(now, timeZone));
  for (let days = (weekday - today.getUTCDay() + 7) % 7; ; days += 7) {
    const wall = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days, hour, minute);
    const moment = toMoment(wall, timeZone);
    if (moment > now) return moment;
  }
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
