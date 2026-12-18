"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Field, Notice } from "@/components/ui";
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
    <Card id="try" icon="sparkles" title="Try your keys" description="Writes a short sample. Nothing is saved or posted.">
      <form method="post" onSubmit={onSubmit} className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
        <Field
          id="topic"
          label="Topic"
          placeholder="What I learned moving an ERP to Azure"
          maxLength={200}
          autoComplete="off"
          required
        />
        <Button type="submit" icon="sparkles" disabled={busy}>
          {busy ? "Writing…" : "Write a sample"}
        </Button>
      </form>
      {error && <Notice tone="error">{error}</Notice>}
      {sample && (
        <div role="status" className="grid gap-3 rounded-xl bg-subtle p-4">
          {sample.skipped.map(({ label, message }) => (
            <p key={label} className="text-sm text-danger">
              {label} was skipped. {message}
            </p>
          ))}
          <p className="max-w-prose leading-relaxed whitespace-pre-wrap break-words">{sample.text}</p>
          <p className="text-sm text-muted">
            Written by {sample.label} ({sample.model})
          </p>
        </div>
      )}
    </Card>
  );
}
