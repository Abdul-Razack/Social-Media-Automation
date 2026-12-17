"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { readTimes, TimesFields } from "@/components/times-fields";
import { Button, Field, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { PlanPage } from "@/lib/server";

export function PlanForm({ plan, settings, limits, timeZones }: Pick<PlanPage, "plan" | "settings" | "limits"> & { timeZones: string[] }) {
  const router = useRouter();
  const [endless, setEndless] = useState(plan !== null && plan.days === null);
  const [perDay, setPerDay] = useState(settings.times.length);
  const [weekdays, setWeekdays] = useState(settings.weekdays.length);
  const weekly = perDay * weekdays;
  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    await api("PUT", "/api/plan", {
      ...readTimes(form),
      days: endless ? null : Number(form.get("days")),
      mix: { github: Number(form.get("github")), internet: Number(form.get("internet")) },
      remind: form.get("remind") === "on",
    });
    router.refresh();
  });

  return (
    <form
      method="post"
      onSubmit={onSubmit}
      onChange={(event) => {
        clearError();
        setWeekdays(new FormData(event.currentTarget).getAll("weekday").length);
      }}
      className="grid grid-cols-1 gap-6"
    >
      <TimesFields settings={settings} maxTimes={limits.maxTimes} timeZones={timeZones} onTimesChange={setPerDay} />
      <p className={`text-sm ${weekly > limits.maxWeekly ? "text-danger" : "text-muted"}`} aria-live="polite">
        {weekly === 0
          ? "Choose at least one day."
          : `That's ${weekly} ${weekly === 1 ? "post" : "posts"} a week.${weekly > limits.maxWeekly ? ` You can have up to ${limits.maxWeekly}.` : ""}`}
      </p>
      <fieldset className="grid gap-3">
        <legend className="pb-1.5 text-sm font-medium">How long</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={endless} onChange={(event) => setEndless(event.target.checked)} className="size-4 accent-accent" />
          Keep going until I stop it
        </label>
        {!endless && (
          <div className="sm:max-w-60">
            <Field
              id="days" label="Number of days" type="number" min={1} max={limits.maxDays} defaultValue={plan?.days ?? limits.days} required
              hint={plan ? "Counted from the day your plan started." : undefined}
            />
          </div>
        )}
      </fieldset>
      <fieldset className="grid gap-3">
        <legend className="pb-1.5 text-sm font-medium">What to post about</legend>
        <div className="grid grid-cols-2 gap-4 sm:max-w-md">
          <Field id="github" label="GitHub posts" type="number" min={0} max={10} defaultValue={plan?.mix.github ?? 1} required />
          <Field id="internet" label="Internet posts" type="number" min={0} max={10} defaultValue={plan?.mix.internet ?? 1} required />
        </div>
        <p className="max-w-prose text-xs text-muted">
          2 and 1 means two GitHub posts for every internet post. If one kind runs out, the other fills in. Use 0 to leave one out completely.
        </p>
      </fieldset>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" name="remind" defaultChecked={plan?.remind ?? true} className="size-4 accent-accent" />
        Remind me when a posting time comes close and nothing is approved
      </label>
      <div className="grid gap-3 sm:justify-items-start">
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : plan ? "Save plan" : "Start plan"}
        </Button>
      </div>
    </form>
  );
}
