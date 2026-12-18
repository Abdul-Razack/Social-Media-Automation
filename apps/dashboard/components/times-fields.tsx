"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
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

/** The days and times posts go out. */
export function TimesFields({
  settings,
  maxTimes,
  timeZones,
}: {
  settings: { weekdays: number[]; times: string[]; timeZone: string };
  maxTimes: number;
  timeZones: string[];
}) {
  const [times, setTimes] = useState(settings.times.map((time, id) => ({ id, time })));
  return (
    <>
      <fieldset className="grid gap-1.5">
        <legend className="pb-1.5 text-sm font-medium">Days</legend>
        <div className="flex flex-wrap gap-2">
          {days.map(({ id, name }) => (
            <label
              key={id}
              className="grid h-10 min-w-12 cursor-pointer place-items-center rounded-lg border border-line bg-surface px-3 text-sm font-medium text-muted shadow-card transition-colors has-checked:border-accent has-checked:bg-accent has-checked:text-on-accent has-focus-visible:ring-3 has-focus-visible:ring-accent/30"
            >
              <input type="checkbox" name="weekday" value={id} defaultChecked={settings.weekdays.includes(id)} className="sr-only" />
              {name}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset className="grid content-start gap-2">
          <legend className="pb-1.5 text-sm font-medium">Times</legend>
          {times.map(({ id, time }, index) => (
            <div key={id} className="flex items-center gap-2">
              <input type="time" name="time" aria-label={`Time ${index + 1}`} defaultValue={time} required className={inputStyles} />
              {times.length > 1 && (
                <button
                  type="button"
                  onClick={() => setTimes(times.filter((other) => other.id !== id))}
                  aria-label={`Remove time ${index + 1}`}
                  className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger"
                >
                  <Icon name="close" />
                </button>
              )}
            </div>
          ))}
          {times.length < maxTimes && (
            <button
              type="button"
              onClick={() => setTimes([...times, { id: Math.max(...times.map(({ id }) => id)) + 1, time: "" }])}
              className="flex w-fit items-center gap-1.5 py-1 text-sm font-medium text-accent hover:underline"
            >
              <Icon name="plus" /> Add a time
            </button>
          )}
        </fieldset>
        <TimeZoneSelect value={settings.timeZone} timeZones={timeZones} />
      </div>
    </>
  );
}
