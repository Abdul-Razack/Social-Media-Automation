"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { TimeZoneSelect } from "@/components/time-zone";
import { Button, inputStyles, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { PostingSettings } from "@/lib/server";

// Monday first, with the numbers the backend uses.
const days = [
  { id: 1, name: "Mon" }, { id: 2, name: "Tue" }, { id: 3, name: "Wed" }, { id: 4, name: "Thu" },
  { id: 5, name: "Fri" }, { id: 6, name: "Sat" }, { id: 0, name: "Sun" },
];

export function PostingTimes({
  settings,
  maxTimes,
  timeZones,
}: {
  settings: PostingSettings;
  maxTimes: number;
  timeZones: string[];
}) {
  const router = useRouter();
  const [times, setTimes] = useState(settings.times.map((time, id) => ({ id, time })));
  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    await api("PUT", "/api/schedule/settings", {
      weekdays: form.getAll("weekday").map(Number),
      times: form.getAll("time"),
      timeZone: form.get("timeZone"),
      paused: form.get("active") !== "on",
    });
    router.refresh();
  });

  return (
    <section aria-labelledby="times-heading" className="grid grid-cols-1 gap-4 rounded-lg border border-line bg-surface p-5">
      <div className="grid gap-1">
        <h2 id="times-heading" className="text-lg font-semibold">
          When posts go out
        </h2>
        <p className="text-sm text-muted">One post at each time. A change moves planned posts too, except times you set yourself.</p>
      </div>
      <form method="post" onSubmit={onSubmit} onChange={clearError} className="grid grid-cols-1 gap-5">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" name="active" defaultChecked={!settings.paused} className="size-4 accent-accent" />
          Post approved posts by themselves
        </label>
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
                    onClick={() => setTimes(times.filter((other) => other.id !== id))}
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
                onClick={() => setTimes([...times, { id: Math.max(...times.map(({ id }) => id)) + 1, time: "" }])}
                className="w-fit py-2 text-sm text-accent underline underline-offset-4"
              >
                Add a time
              </button>
            )}
          </fieldset>
          <TimeZoneSelect value={settings.timeZone} timeZones={timeZones} />
        </div>
        <div className="grid gap-3 sm:justify-items-start">
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save times"}
          </Button>
        </div>
      </form>
    </section>
  );
}
