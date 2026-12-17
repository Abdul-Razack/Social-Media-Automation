"use client";

import { useRouter } from "next/navigation";
import { readTimes, TimesFields } from "@/components/times-fields";
import { Button, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { PostingSettings } from "@/lib/server";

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
  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    await api("PUT", "/api/schedule/settings", { ...readTimes(form), paused: form.get("active") !== "on" });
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
        <TimesFields settings={settings} maxTimes={maxTimes} timeZones={timeZones} />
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
