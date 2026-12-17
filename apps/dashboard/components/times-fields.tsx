"use client";

import { useState } from "react";
import { TimeZoneSelect } from "@/components/time-zone";
import { inputStyles } from "@/components/ui";

// Monday first, with the numbers the backend uses.
const days = [
  { id: 1, name: "Mon" }, { id: 2, name: "Tue" }, { id: 3, name: "Wed" }, { id: 4, name: "Thu" },
  { id: 5, name: "Fri" }, { id: 6, name: "Sat" }, { id: 0, name: "Sun" },
];

/** What TimesFields adds to a form, ready to send. */
export const readTimes = (form: FormData) => ({
  weekdays: form.getAll("weekday").map(Number),
  times: form.getAll("time"),
  timeZone: form.get("timeZone"),
});

/** The days and times posts go out. Used by the plan and the schedule. */
export function TimesFields({
  settings,
  maxTimes,
  timeZones,
  onTimesChange,
}: {
  settings: { weekdays: number[]; times: string[]; timeZone: string };
  maxTimes: number;
  timeZones: string[];
  /** Called with the number of times after one is added or removed. */
  onTimesChange?: (total: number) => void;
}) {
  const [times, setTimes] = useState(settings.times.map((time, id) => ({ id, time })));
  const change = (next: typeof times) => {
    setTimes(next);
    onTimesChange?.(next.length);
  };
  return (
    <>
      <fieldset className="grid gap-1.5">
        <legend className="pb-1.5 text-sm font-medium">Days</legend>
        <div className="flex flex-wrap gap-2">
          {days.map(({ id, name }) => (
            <label
              key={id}
              className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-line px-3 text-sm has-checked:border-accent has-checked:bg-accent-soft"
            >
              <input type="checkbox" name="weekday" value={id} defaultChecked={settings.weekdays.includes(id)} className="size-4 accent-accent" />
              {name}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset className="grid content-start gap-2">
          <legend className="pb-1.5 text-sm font-medium">Times</legend>
          {times.map(({ id, time }, index) => (
            <div key={id} className="flex items-center gap-3">
              <input type="time" name="time" aria-label={`Time ${index + 1}`} defaultValue={time} required className={inputStyles} />
              {times.length > 1 && (
                <button
                  type="button"
                  onClick={() => change(times.filter((other) => other.id !== id))}
                  aria-label={`Remove time ${index + 1}`}
                  className="py-2 text-sm text-danger underline underline-offset-4"
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          {times.length < maxTimes && (
            <button
              type="button"
              onClick={() => change([...times, { id: Math.max(...times.map(({ id }) => id)) + 1, time: "" }])}
              className="w-fit py-2 text-sm text-accent underline underline-offset-4"
            >
              Add a time
            </button>
          )}
        </fieldset>
        <TimeZoneSelect value={settings.timeZone} timeZones={timeZones} />
      </div>
    </>
  );
}
