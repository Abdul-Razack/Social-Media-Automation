"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, Field, inputStyles, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import { AI_PROVIDERS } from "@/lib/providers";

export function AddConnection() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    setSaved(null);
    const label = String(form.get("label")).trim();
    await api("POST", "/api/connections", {
      provider: form.get("provider"),
      label,
      secret: form.get("secret"),
    });
    formRef.current?.reset();
    setSaved(label);
    router.refresh();
  });

  return (
    <section aria-labelledby="add-heading" className="grid gap-4 rounded-lg border border-line bg-surface p-5">
      <h2 id="add-heading" className="text-lg font-semibold">
        Add an AI key
      </h2>
      <form method="post" ref={formRef} onSubmit={onSubmit} onChange={clearError} className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-1.5">
          <label htmlFor="provider" className="text-sm font-medium">
            Provider
          </label>
          <select id="provider" name="provider" className={inputStyles}>
            {AI_PROVIDERS.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.name}
              </option>
            ))}
          </select>
        </div>
        <Field id="label" label="Name" placeholder="My Gemini key" maxLength={60} autoComplete="off" required />
        <div className="sm:col-span-2">
          <Field
            id="secret"
            label="API key"
            type="password"
            // Stops password managers from saving the key as a login.
            autoComplete="new-password"
            spellCheck={false}
            required
          />
        </div>
        <div className="grid gap-3 sm:col-span-2 sm:justify-items-start">
          {error && <Notice tone="error">{error}</Notice>}
          {saved && <Notice tone="info">{saved} is saved.</Notice>}
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save key"}
          </Button>
        </div>
      </form>
    </section>
  );
}
