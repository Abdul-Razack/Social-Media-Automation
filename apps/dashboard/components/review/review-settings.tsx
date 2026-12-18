"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { TimeZoneSelect } from "@/components/time-zone";
import { Button, Field, inputStyles, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { ReviewSettings } from "@/lib/server";

const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function ReviewSettingsForm({
  settings,
  maxPosts,
  hasPlan,
  timeZones,
}: {
  settings: ReviewSettings;
  maxPosts: number;
  hasPlan: boolean;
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

  return (
    <form
      method="post"
      onSubmit={onSubmit}
      onChange={() => {
        clearError();
        setSaved(false);
      }}
      className="grid gap-5"
    >
      <label className="flex items-center justify-between gap-4 rounded-lg bg-subtle px-3 py-2.5 text-sm font-medium">
        Prepare posts for me every week
        <input type="checkbox" name="enabled" defaultChecked={settings.enabled} className="size-4" />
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
        <TimeZoneSelect id="reviewTimeZone" value={settings.timeZone} timeZones={timeZones} />
        {hasPlan ? (
          <div className="grid content-start gap-1.5 text-sm">
            <span className="font-medium">Posts each week</span>
            <span className="py-2 text-muted">As many as autopilot needs</span>
            <input type="hidden" name="posts" value={settings.posts} />
          </div>
        ) : (
          <Field id="posts" label="Posts each week" type="number" min={1} max={maxPosts} defaultValue={settings.posts} required />
        )}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="email" defaultChecked={settings.email} className="size-4" />
        Email me when they&apos;re ready, or when something needs me
      </label>
      <div className="grid gap-3 sm:justify-items-start">
        {error && <Notice tone="error">{error}</Notice>}
        {saved && <Notice tone="success">Your weekly review is saved.</Notice>}
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save weekly review"}
        </Button>
      </div>
    </form>
  );
}
