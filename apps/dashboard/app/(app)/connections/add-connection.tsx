"use client";

import { AI_PROVIDERS, findProvider } from "@social/providers/catalog";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, Field, inputStyles, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api, ApiError } from "@/lib/api";
import type { Connection } from "@/lib/server";

/** A saved key stays saved even if the test can't run, so this never throws. */
async function testSavedKey({ id, label }: Connection) {
  try {
    const { connection } = await api<{ connection: Connection }>("POST", `/api/connections/${id}/test`, {});
    return connection.problem
      ? { tone: "error" as const, text: `${label} is saved, but there's a problem. ${connection.problem}` }
      : { tone: "info" as const, text: `${label} is saved and working.` };
  } catch (error) {
    const reason = error instanceof ApiError ? error.message : "";
    return { tone: "error" as const, text: `${label} is saved, but the test didn't run. ${reason}` };
  }
}

export function AddConnection() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [providerId, setProviderId] = useState<string>(AI_PROVIDERS[0].id);
  const [result, setResult] = useState<Awaited<ReturnType<typeof testSavedKey>> | null>(null);
  const provider = findProvider(providerId) ?? AI_PROVIDERS[0];

  const { busy, error, onSubmit, clearError } = useSubmit(async (form) => {
    setResult(null);
    const { connection } = await api<{ connection: Connection }>("POST", "/api/connections", {
      provider: providerId,
      label: form.get("label"),
      secret: form.get("secret"),
    });
    formRef.current?.reset();
    setResult(await testSavedKey(connection));
    router.refresh();
  });

  return (
    <section aria-labelledby="add-heading" className="grid gap-4 rounded-lg border border-line bg-surface p-5">
      <h2 id="add-heading" className="text-lg font-semibold">
        Add an AI key
      </h2>
      <form
        method="post"
        ref={formRef}
        onSubmit={onSubmit}
        onChange={clearError}
        className="grid gap-4 sm:grid-cols-2"
      >
        <div className="grid content-start gap-1.5">
          <label htmlFor="provider" className="text-sm font-medium">
            Provider
          </label>
          <select
            id="provider"
            value={providerId}
            onChange={(event) => setProviderId(event.target.value)}
            aria-describedby="provider-hint"
            className={inputStyles}
          >
            {AI_PROVIDERS.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <p id="provider-hint" className="text-xs text-muted">
            Starts with {provider.modelName}. You can change the model after adding the key.{" "}
            <a href={provider.keyUrl} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-4">
              Get a key from {provider.keySite}
            </a>
          </p>
        </div>
        <Field
          id="label"
          label="Name"
          placeholder={`My ${provider.name} key`}
          maxLength={60}
          autoComplete="off"
          required
        />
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
          {provider.notice && <p className="text-sm text-muted">{provider.notice}</p>}
          {error && <Notice tone="error">{error}</Notice>}
          {result && <Notice tone={result.tone}>{result.text}</Notice>}
          <Button type="submit" disabled={busy}>
            {busy ? "Saving and testing…" : "Save and test"}
          </Button>
        </div>
      </form>
    </section>
  );
}
