"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";

interface Sample {
  text: string;
  label: string;
  model: string;
  skipped: { label: string; message: string }[];
}

export function TryIt() {
  const router = useRouter();
  const [sample, setSample] = useState<Sample | null>(null);
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    setSample(null);
    try {
      setSample(await api<Sample>("POST", "/api/ai/try", { topic: form.get("topic") }));
    } finally {
      // A key's status can change after it's used.
      router.refresh();
    }
  });

  return (
    <section aria-labelledby="try-heading" className="grid gap-4 rounded-lg border border-line bg-surface p-5">
      <div className="grid gap-1">
        <h2 id="try-heading" className="text-lg font-semibold">
          Try your keys
        </h2>
        <p className="text-sm text-muted">Writes a short sample. Nothing is saved or posted.</p>
      </div>
      <form method="post" onSubmit={onSubmit} className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
        <Field
          id="topic"
          label="Topic"
          placeholder="What I learned moving an ERP to Azure"
          maxLength={200}
          autoComplete="off"
          required
        />
        <Button type="submit" disabled={busy}>
          {busy ? "Writing…" : "Write a sample"}
        </Button>
      </form>
      {error && <Notice tone="error">{error}</Notice>}
      {sample && (
        <div role="status" className="grid gap-3">
          {sample.skipped.map(({ label, message }) => (
            <p key={label} className="text-sm text-danger">
              {label} was skipped. {message}
            </p>
          ))}
          <p className="max-w-prose whitespace-pre-wrap break-words">{sample.text}</p>
          <p className="text-sm text-muted">
            Written by {sample.label} ({sample.model})
          </p>
        </div>
      )}
    </section>
  );
}
