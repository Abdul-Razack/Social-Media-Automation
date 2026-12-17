"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, inputStyles, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { ReviewSettings } from "@/lib/server";

const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function ReviewSettingsForm({
  settings,
  maxPosts,
  timeZones,
}: {
  settings: ReviewSettings;
  maxPosts: number;
  timeZones: string[];
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    setSaved(false);
    await api("PUT", "/api/review/settings", {
      enabled: form.get("enabled") === "on",
      weekday: Number(form.get("weekday")),
      time: form.get("time"),
      timeZone: form.get("timeZone"),
      posts: Number(form.get("posts")),
      email: form.get("email") === "on",
    });
    setSaved(true);
    router.refresh();
  });
  // A browser can report a zone under an older name than the list uses.
  const zones = timeZones.includes(settings.timeZone) ? timeZones : [settings.timeZone, ...timeZones];

  return (
    <section aria-labelledby="weekly-heading" className="grid gap-4 rounded-lg border border-line bg-surface p-5">
      <h2 id="weekly-heading" className="text-lg font-semibold">
        Every week
      </h2>
      <form
        method="post"
        onSubmit={onSubmit}
        onChange={() => {
          clearError();
          setSaved(false);
        }}
        className="grid gap-4"
      >
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" name="enabled" defaultChecked={settings.enabled} className="size-4 accent-accent" />
          Prepare posts for me every week
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid content-start gap-1.5">
            <label htmlFor="weekday" className="text-sm font-medium">
              Day
            </label>
            <select id="weekday" name="weekday" defaultValue={settings.weekday} className={inputStyles}>
              {days.map((day, index) => (
                <option key={day} value={index}>
                  {day}
                </option>
              ))}
            </select>
          </div>
          <Field id="time" label="Time" type="time" defaultValue={settings.time} required />
          <div className="grid content-start gap-1.5">
            <label htmlFor="timeZone" className="text-sm font-medium">
              Time zone
            </label>
            <select id="timeZone" name="timeZone" defaultValue={settings.timeZone} className={inputStyles}>
              {zones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </div>
          <Field id="posts" label="Posts each week" type="number" min={1} max={maxPosts} defaultValue={settings.posts} required />
        </div>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" name="email" defaultChecked={settings.email} className="size-4 accent-accent" />
          Email me when they&apos;re ready
        </label>
        <div className="grid gap-3 sm:justify-items-start">
          {error && <Notice tone="error">{error}</Notice>}
          {saved && <Notice tone="info">Saved.</Notice>}
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </section>
  );
}
