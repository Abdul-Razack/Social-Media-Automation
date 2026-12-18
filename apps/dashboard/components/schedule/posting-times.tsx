"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { readTimes, TimesFields } from "@/components/times-fields";
import { Button, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { PostingSettings } from "@/lib/server";

/** The one place where the days and times posts go out are chosen. */
export function PostingTimes({
  settings,
  maxTimes,
  timeZones,
  onSaved,
}: {
  settings: PostingSettings;
  maxTimes: number;
  timeZones: string[];
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    setSaved(false);
    await api("PUT", "/api/schedule/settings", { ...readTimes(form), paused: form.get("active") !== "on" });
    setSaved(true);
    router.refresh();
    onSaved?.();
  });

  return (
    <form
      method="post"
      onSubmit={onSubmit}
      onChange={() => {
        clearError();
        setSaved(false);
      }}
      className="grid grid-cols-1 gap-5"
    >
      <label className="flex items-center justify-between gap-4 rounded-lg bg-subtle px-3 py-2.5 text-sm font-medium">
        Post approved posts by themselves
        <input type="checkbox" name="active" defaultChecked={!settings.paused} className="size-4" />
      </label>
      <TimesFields settings={settings} maxTimes={maxTimes} timeZones={timeZones} />
      <p className="text-xs text-muted">One post at each time. A change moves scheduled posts too, except times you set yourself.</p>
      <div className="grid gap-3 sm:justify-items-start">
        {error && <Notice tone="error">{error}</Notice>}
        {saved && <Notice tone="success">Your posting times are saved.</Notice>}
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save posting times"}
        </Button>
      </div>
    </form>
  );
}
