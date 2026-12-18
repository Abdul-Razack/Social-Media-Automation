"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, inputStyles, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api, ApiError } from "@/lib/api";
import type { Connection } from "@/lib/server";

interface Models {
  current: string | null;
  models: { id: string; name: string }[];
}

/** The list comes from the provider each time, so new models show up by themselves. */
export function ModelPicker({ connection, onClose }: { connection: Connection; onClose: () => void }) {
  const router = useRouter();
  const [found, setFound] = useState<Models | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let closed = false;
    api<Models>("GET", `/api/connections/${connection.id}/models`).then(
      (result) => !closed && setFound(result),
      (error) =>
        !closed && setLoadError(error instanceof ApiError ? error.message : "Something went wrong. Try again."),
    );
    return () => {
      closed = true;
    };
  }, [connection.id]);

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    await api("PATCH", `/api/connections/${connection.id}`, { model: form.get("model") });
    try {
      const tested = await api<{ connection: Connection }>("POST", `/api/connections/${connection.id}/test`, {});
      // Stay open, so another model can be chosen straight away.
      if (tested.connection.problem) {
        throw new ApiError(`Saved, but this model didn't work. ${tested.connection.problem}`);
      }
      onClose();
    } finally {
      router.refresh();
    }
  });

  const problem = loadError ?? error;
  const isListed = found?.models.some(({ id }) => id === found.current);
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4">
      <h2 id="model-heading" className="text-lg font-semibold break-words">
        Model for {connection.label}
      </h2>
      {!found && !loadError && <p className="text-sm text-muted">Asking the provider which models you can use…</p>}
      {found && (
        <div className="grid gap-1.5">
          <label htmlFor="model" className="text-sm font-medium">
            Model
          </label>
          <select
            id="model"
            name="model"
            defaultValue={isListed ? found.current! : ""}
            aria-describedby="model-hint"
            className={inputStyles}
            required
          >
            {!isListed && <option value="">Choose a model</option>}
            {found.models.map(({ id, name }) => (
              <option key={id} value={id}>
                {name === id ? id : `${name} (${id})`}
              </option>
            ))}
          </select>
          <p id="model-hint" className="text-xs text-muted">
            Pick one that writes text. Some in this list only make images or sound. We test your choice when you save.
          </p>
        </div>
      )}
      {problem && <Notice tone="error">{problem}</Notice>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !found}>
          {busy ? "Saving and testing…" : "Save and test"}
        </Button>
      </div>
    </form>
  );
}
