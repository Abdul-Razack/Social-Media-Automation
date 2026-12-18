import { Field } from "@/components/ui";
import type { Source, SourceLimits } from "@/lib/server";

/** The settings shared by adding and editing a source. Limits and defaults come from the server. */
export function OptionFields({
  prefix,
  type,
  limits,
  source,
}: {
  prefix: string;
  type: string;
  limits: SourceLimits;
  source?: Source;
}) {
  const { maxAgeDays, refreshHours } = limits;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {type === "github" && (
        <div className="sm:col-span-2">
          <Field
            id={`${prefix}-author`}
            name="author"
            label="Only this person's work (optional)"
            hint="A GitHub username. Leave empty to use everyone's work."
            defaultValue={source?.author}
            maxLength={39}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
      )}
      <label className="flex items-start gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="mine" defaultChecked={source?.mine} className="mt-0.5 size-4 accent-accent" />
        <span>
          <span className="font-medium">This is my own work</span>
          <span className="block text-xs text-muted">
            Posts then say &ldquo;I&rdquo;. Leave it off for other people&apos;s work.
          </span>
        </span>
      </label>
      <Field
        id={`${prefix}-age`}
        name="maxAgeDays"
        label="Skip items older than (days)"
        type="number"
        min={maxAgeDays.min}
        max={maxAgeDays.max}
        defaultValue={source?.maxAgeDays ?? maxAgeDays.default}
        required
      />
      <Field
        id={`${prefix}-refresh`}
        name="refreshHours"
        label="Check for new items every (hours)"
        type="number"
        min={refreshHours.min}
        max={refreshHours.max}
        defaultValue={source?.refreshHours ?? refreshHours.default}
        required
      />
    </div>
  );
}

export const readOptions = (form: FormData) => ({
  author: String(form.get("author") ?? "").trim(),
  mine: form.get("mine") === "on",
  maxAgeDays: Number(form.get("maxAgeDays")),
  refreshHours: Number(form.get("refreshHours")),
});
