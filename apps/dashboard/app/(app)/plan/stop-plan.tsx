"use client";

import { useRef } from "react";
import { Button, Notice } from "@/components/ui";
import { useAction } from "@/components/use-action";
import { api } from "@/lib/api";

export function StopPlan() {
  const { busy, error, run } = useAction();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <div className="grid gap-2">
      <Button variant="quiet" onClick={() => dialog.current?.showModal()}>
        Stop plan
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
      <dialog
        ref={dialog}
        aria-label="Stop this plan?"
        className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-lg border border-line bg-surface p-5 text-ink backdrop:bg-black/50"
      >
        <div className="grid gap-4">
          <p className="text-lg font-semibold">Stop this plan?</p>
          <p className="text-sm text-muted">
            No new drafts are written for it. Posts you already approved still go out, and your drafts stay where they are.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => dialog.current?.close()}>
              Keep it
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                await run(() => api("DELETE", "/api/plan"));
                dialog.current?.close();
              }}
            >
              Stop plan
            </Button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
