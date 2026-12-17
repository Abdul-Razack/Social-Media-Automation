"use client";

import { SOURCE_TYPES } from "@social/sources/catalog";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, Field, inputStyles, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { Source, SourceLimits } from "@/lib/server";
import { OptionFields, readOptions } from "./option-fields";

export function AddSource({ limits }: { limits: SourceLimits }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [typeId, setTypeId] = useState<string>(SOURCE_TYPES[0].id);
  const [added, setAdded] = useState<Source | null>(null);
  const type = SOURCE_TYPES.find(({ id }) => id === typeId) ?? SOURCE_TYPES[0];

  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    setAdded(null);
    const { author, ...options } = readOptions(form);
    const { source } = await api<{ source: Source }>("POST", "/api/sources", {
      type: typeId,
      address: form.get("address"),
      ...(author && { author }),
      ...options,
    });
    formRef.current?.reset();
    setAdded(source);
    router.refresh();
  });

  return (
    <section aria-labelledby="add-heading" className="grid gap-4 rounded-lg border border-line bg-surface p-5">
      <h2 id="add-heading" className="text-lg font-semibold">
        Add a source
      </h2>
      <form method="post" ref={formRef} onSubmit={onSubmit} onChange={clearError} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
          <div className="grid content-start gap-1.5">
            <label htmlFor="type" className="text-sm font-medium">
              Type
            </label>
            <select
              id="type"
              value={typeId}
              onChange={(event) => setTypeId(event.target.value)}
              aria-describedby="type-hint"
              className={inputStyles}
            >
              {SOURCE_TYPES.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <Field
            id="address"
            label={type.addressLabel}
            placeholder={type.placeholder}
            maxLength={2000}
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
        </div>
        <p id="type-hint" className="text-sm text-muted">
          {type.description}
        </p>
        <details>
          <summary className="w-fit cursor-pointer py-1 text-sm text-accent">More options</summary>
          <div className="pt-3">
            <OptionFields prefix="add" type={typeId} limits={limits} />
          </div>
        </details>
        <div className="grid gap-3 sm:justify-items-start">
          {error && <Notice tone="error">{error}</Notice>}
          {added && (
            <Notice tone="info">
              {added.name} is added, with {added.itemCount} {added.itemCount === 1 ? "item" : "items"}.
            </Notice>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? "Reading it…" : "Add source"}
          </Button>
        </div>
      </form>
    </section>
  );
}
