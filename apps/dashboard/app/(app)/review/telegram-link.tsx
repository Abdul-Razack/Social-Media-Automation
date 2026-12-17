"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Notice } from "@/components/ui";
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
    <section aria-labelledby="telegram-heading" className="grid gap-3 rounded-lg border border-line bg-surface p-5">
      <h2 id="telegram-heading" className="text-lg font-semibold">
        Telegram
      </h2>
      {linkedTo ? (
        <>
          <p className="text-sm text-muted">
            Linked to {linkedTo}. Posts arrive there with buttons to approve, skip, edit or rewrite.
          </p>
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
        <p className="text-sm text-muted">Approving in Telegram isn&apos;t set up on this server yet.</p>
      ) : url ? (
        <>
          <p className="text-sm text-muted">
            Open the link, then press Start in Telegram. The link is only for you and works once.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-10 items-center rounded-md bg-accent px-4 text-sm font-medium text-on-accent hover:opacity-90"
            >
              Open Telegram
            </a>
            <Button variant="quiet" onClick={() => router.refresh()}>
              I pressed Start
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">Get your posts in Telegram, and approve them there with one tap.</p>
          <div>
            <Button
              variant="quiet"
              disabled={busy}
              onClick={() => run(async () => setUrl((await api<{ url: string }>("POST", "/api/telegram/link", {})).url))}
            >
              Link Telegram
            </Button>
          </div>
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
}
