"use client";

import { CARD_SIZES, type PreferenceLimits, type Preferences } from "@social/content/preferences";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button, Field, inputStyles, Notice, TextArea } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";

const lines = (value: FormDataEntryValue | null) =>
  String(value ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
/** Posts contain blank lines themselves, so a line of dashes separates them. */
const examplesFrom = (value: FormDataEntryValue | null) =>
  String(value ?? "").split(/^\s*-{3,}\s*$/m).map((post) => post.trim()).filter(Boolean);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-4 rounded-lg border border-line bg-surface p-5">
      <legend className="float-left w-full text-lg font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

function Colour({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label htmlFor={id} className="flex items-center gap-3 text-sm font-medium">
      <input
        id={id}
        type="color"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-14 rounded-md border border-line bg-surface p-1"
      />
      {label}
    </label>
  );
}

export function StyleForm({ values, limits }: { values: Preferences; limits: PreferenceLimits }) {
  const router = useRouter();
  const [card, setCard] = useState(values.card);
  const [saved, setSaved] = useState(false);
  const size = CARD_SIZES.find(({ id }) => id === card.size) ?? CARD_SIZES[0];
  const change = (part: Partial<Preferences["card"]>) => {
    setSaved(false);
    setCard((current) => ({ ...current, ...part }));
  };

  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    setSaved(false);
    await api("PUT", "/api/preferences", {
      about: form.get("about"),
      audience: form.get("audience"),
      tone: form.get("tone"),
      language: form.get("language"),
      maxLength: Number(form.get("maxLength")),
      hashtags: Number(form.get("hashtags")),
      emoji: form.get("emoji") === "on",
      creditText: form.get("creditText"),
      bannedPhrases: lines(form.get("bannedPhrases")),
      clientNames: lines(form.get("clientNames")),
      examples: examplesFrom(form.get("examples")),
      card,
    } satisfies Record<keyof Preferences, unknown>);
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
      className="grid gap-6"
    >
      <Section title="How you write">
        <TextArea id="about" label="About you" defaultValue={values.about} maxLength={1000} placeholder="I build ERP systems for small factories." />
        <TextArea id="audience" label="Who reads your posts" defaultValue={values.audience} maxLength={500} rows={2} placeholder="Owners and IT managers of small companies" />
        <TextArea id="tone" label="Tone" defaultValue={values.tone} maxLength={500} rows={2} />
        <TextArea
          id="examples"
          label="Posts you like"
          hint="Paste up to 5 posts you wrote, so drafts sound like you. Put a line with --- between them."
          defaultValue={values.examples.join("\n---\n")}
          rows={6}
        />
      </Section>

      <Section title="Format">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="language" label="Language" defaultValue={values.language} maxLength={60} required />
          <Field
            id="maxLength"
            label="Longest post (characters)"
            type="number"
            min={limits.maxLength.min}
            max={limits.maxLength.max}
            defaultValue={values.maxLength}
            required
          />
          <Field id="hashtags" label="Hashtags" type="number" min={0} max={10} defaultValue={values.hashtags} required />
          <Field id="creditText" label="Words before the source link" defaultValue={values.creditText} maxLength={40} required />
        </div>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" name="emoji" defaultChecked={values.emoji} className="size-4 accent-accent" />
          Emoji are fine
        </label>
      </Section>

      <Section title="Never write">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextArea id="bannedPhrases" label="Phrases to avoid" hint="One on each line." defaultValue={values.bannedPhrases.join("\n")} rows={5} />
          <TextArea
            id="clientNames"
            label="Client names"
            hint="One on each line. They're removed before anything is sent to the AI."
            defaultValue={values.clientNames.join("\n")}
            rows={5}
          />
        </div>
      </Section>

      <Section title="Quote card">
        <div className="grid gap-6 sm:grid-cols-[1fr_16rem]">
          <div className="grid content-start gap-4">
            <Field
              id="cardName"
              label="Name on the card (optional)"
              value={card.name}
              onChange={(event) => change({ name: event.target.value })}
              maxLength={60}
            />
            <div className="grid gap-1.5">
              <label htmlFor="cardSize" className="text-sm font-medium">
                Shape
              </label>
              <select
                id="cardSize"
                value={card.size}
                onChange={(event) => change({ size: event.target.value as typeof card.size })}
                className={inputStyles}
              >
                {CARD_SIZES.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              <Colour id="background" label="Background" value={card.background} onChange={(background) => change({ background })} />
              <Colour id="ink" label="Words" value={card.ink} onChange={(ink) => change({ ink })} />
              <Colour id="accent" label="Accent" value={card.accent} onChange={(accent) => change({ accent })} />
            </div>
          </div>
          <div
            aria-hidden
            className="flex w-full max-w-64 flex-col justify-between rounded-md p-[9%]"
            style={{ aspectRatio: `${size.width} / ${size.height}`, background: card.background, color: card.ink }}
          >
            <span className="block h-1 w-7" style={{ background: card.accent }} />
            <span className="text-xl leading-snug font-bold">Your words will look like this.</span>
            <span className="truncate text-xs" style={{ color: card.accent }}>
              {card.name || "\u00a0"}
            </span>
          </div>
        </div>
      </Section>

      <div className="grid gap-3 sm:justify-items-start">
        {error && <Notice tone="error">{error}</Notice>}
        {saved && <Notice tone="info">Your writing style is saved.</Notice>}
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save style"}
        </Button>
      </div>
    </form>
  );
}
