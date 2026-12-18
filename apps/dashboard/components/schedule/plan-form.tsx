"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { PlanPage } from "@/lib/server";

/** How long autopilot runs, and what it writes about. The days and times come from the posting times. */
export function PlanForm({ plan, settings, limits }: Pick<PlanPage, "plan" | "settings" | "limits">) {
  const router = useRouter();
  const [endless, setEndless] = useState(plan !== null && plan.days === null);
  const [saved, setSaved] = useState(false);
  const weekly = settings.weekdays.length * settings.times.length;
  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    setSaved(false);
    await api("PUT", "/api/plan", {
      weekdays: settings.weekdays,
      times: settings.times,
      timeZone: settings.timeZone,
      days: endless ? null : Number(form.get("days")),
      mix: { github: Number(form.get("github")), internet: Number(form.get("internet")) },
      remind: form.get("remind") === "on",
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
      className="grid grid-cols-1 gap-5"
    >
      <p className={`rounded-lg px-3 py-2 text-sm ${weekly > limits.maxWeekly || weekly === 0 ? "bg-danger-soft text-danger" : "bg-subtle text-muted"}`}>
        {weekly === 0
          ? "Choose at least one posting day above first."
          : `Fills your posting times: ${weekly} ${weekly === 1 ? "post" : "posts"} a week.${weekly > limits.maxWeekly ? ` Autopilot allows up to ${limits.maxWeekly}, so remove some times.` : ""}`}
      </p>
      <fieldset className="grid gap-3">
        <legend className="pb-1.5 text-sm font-medium">How long</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={endless} onChange={(event) => setEndless(event.target.checked)} className="size-4" />
          Keep going until I stop it
        </label>
        {!endless && (
          <div className="sm:max-w-48">
            <Field
              id="days" label="Number of days" type="number" min={1} max={limits.maxDays} defaultValue={plan?.days ?? limits.days} required
              hint={plan ? "Counted from the day it started." : undefined}
            />
          </div>
        )}
      </fieldset>
      <fieldset className="grid gap-3">
        <legend className="pb-1.5 text-sm font-medium">What to post about</legend>
        <div className="grid grid-cols-2 gap-4 sm:max-w-sm">
          <Field id="github" label="GitHub posts" type="number" min={0} max={10} defaultValue={plan?.mix.github ?? 1} required />
          <Field id="internet" label="Internet posts" type="number" min={0} max={10} defaultValue={plan?.mix.internet ?? 1} required />
        </div>
        <p className="max-w-prose text-xs text-muted">
          2 and 1 means two GitHub posts for every internet post. If one kind runs out, the other fills in. Use 0 to leave one out completely.
        </p>
      </fieldset>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="remind" defaultChecked={plan?.remind ?? true} className="size-4" />
        Remind me when a posting time comes close and nothing is approved
      </label>
      <div className="grid gap-3 sm:justify-items-start">
        {error && <Notice tone="error">{error}</Notice>}
        {saved && <Notice tone="success">{plan ? "Autopilot is updated." : "Autopilot is on."}</Notice>}
        <Button type="submit" icon={plan ? undefined : "play"} disabled={busy || weekly === 0 || weekly > limits.maxWeekly}>
          {busy ? "Saving…" : plan ? "Save changes" : "Turn on autopilot"}
        </Button>
      </div>
    </form>
  );
}
