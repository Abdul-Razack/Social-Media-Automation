"use client";

import { useRef } from "react";
import { Button, dialogStyles, Notice } from "@/components/ui";
import { useAction } from "@/components/use-action";
import { api } from "@/lib/api";

export function StopPlan() {
  const { busy, error, run } = useAction();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <div className="grid gap-2">
      <Button variant="quiet" size="sm" icon="pause" onClick={() => dialog.current?.showModal()}>
        Turn off
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
      <dialog ref={dialog} aria-label="Turn off autopilot?" className={dialogStyles}>
        <div className="grid gap-4">
          <p className="text-lg font-semibold">Turn off autopilot?</p>
          <p className="text-sm text-muted">
            No new drafts are written for it. Posts you already approved still go out, and your drafts stay where they are.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => dialog.current?.close()}>
              Keep it on
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                await run(() => api("DELETE", "/api/plan"));
                dialog.current?.close();
              }}
            >
              Turn off
            </Button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
