"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, ButtonAnchor, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

export function TelegramLink({ available, linkedTo }: { available: boolean; linkedTo: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      {linkedTo ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone="success" dot>
              Linked
            </Badge>
            <p className="text-sm text-muted">
              Posts arrive in {linkedTo} with buttons to approve, skip, edit or rewrite.
            </p>
          </div>
          <div>
            <Button
              variant="quiet"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api("DELETE", "/api/telegram/link");
                  setUrl(null);
                  router.refresh();
                })
              }
            >
              Unlink Telegram
            </Button>
          </div>
        </>
      ) : !available ? (
        <Notice tone="info">
          Telegram isn&apos;t set up on this server yet. The server owner adds a bot token to turn it on.
        </Notice>
      ) : url ? (
        <>
          <p className="text-sm text-muted">Open the link, then press Start in Telegram. The link is only for you and works once.</p>
          <div className="flex flex-wrap items-center gap-2">
            <ButtonAnchor href={url} target="_blank" rel="noreferrer" icon="external">
              Open Telegram
            </ButtonAnchor>
            <Button variant="quiet" onClick={() => router.refresh()}>
              I pressed Start
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button
            icon="message"
            disabled={busy}
            onClick={() => run(async () => setUrl((await api<{ url: string }>("POST", "/api/telegram/link", {})).url))}
          >
            Link Telegram
          </Button>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
