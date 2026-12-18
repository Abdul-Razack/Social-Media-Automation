"use client";

import { findGateway, findPlatform, GATEWAYS, PRIVACY_LEVELS } from "@social/platforms/catalog";
import { PLATFORM_ERROR_MESSAGES, type PlatformErrorKind } from "@social/platforms/errors";
import { useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { actionStyles, Badge, Button, dialogStyles, Field, inputStyles, Notice, textLinkStyles } from "@/components/ui";
import { useAction } from "@/components/use-action";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";
import type { AccountConnection, GatewayStatus, SocialAccount } from "@/lib/server";
import { useRouter } from "next/navigation";

const formatNames = { image: "Image card", video: "Short video" };

/** What the platform's page sent the user back with. */
function resultText(gatewayId: string | undefined, result: string) {
  const gateway = findGateway(gatewayId ?? "");
  if (result === "connected") {
    return { tone: "success" as const, text: `${gateway?.title ?? "The account"} is connected. Approved posts go to every account that's switched on.` };
  }
  if (result === "cancelled") return { tone: "error" as const, text: "You cancelled, so nothing was connected." };
  if (result === "no_accounts") return { tone: "error" as const, text: gateway?.needs ?? PLATFORM_ERROR_MESSAGES.no_accounts };
  if (result in PLATFORM_ERROR_MESSAGES && result !== "reconnect") {
    return { tone: "error" as const, text: PLATFORM_ERROR_MESSAGES[result as PlatformErrorKind] };
  }
  return { tone: "error" as const, text: "That didn't work, or it took too long. Try connecting again." };
}

export function SocialAccounts({
  gateways,
  connections,
  result,
}: {
  gateways: GatewayStatus[];
  connections: AccountConnection[];
  result?: { gateway?: string; result: string };
}) {
  const notice = result && resultText(result.gateway, result.result);
  return (
    <section aria-label="Where your posts go" className="grid grid-cols-1 gap-4">
      <p className="max-w-prose text-sm text-muted">
        You log in on the platform&apos;s own page, so we never see your password. Only posts you approved are sent.
      </p>
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <ul className="grid grid-cols-1 gap-4">
        {GATEWAYS.map((gateway) => {
          const status = gateways.find(({ id }) => id === gateway.id);
          // The server leaves out ways it doesn't offer, like Buffer once LinkedIn's own app is set up.
          if (!status) return null;
          const mine = connections.filter((connection) => connection.gateway === gateway.id);
          return (
            <li key={gateway.id} className="grid grid-cols-1 gap-4 rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6">
              <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
                <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-sm font-bold text-accent" aria-hidden>
                  {gateway.title.charAt(0)}
                </span>
                <div className="grid min-w-0 flex-1 basis-56 gap-1">
                  <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                    {gateway.title}
                    {mine.length > 0 && (
                      <Badge tone={mine.some(({ problem }) => problem) ? "danger" : "success"} dot>
                        {mine.some(({ problem }) => problem) ? "Needs attention" : "Connected"}
                      </Badge>
                    )}
                  </h3>
                  <p className="text-sm text-muted">{gateway.about}</p>
                </div>
                {status?.canSignIn && <ConnectButton gateway={gateway} again={mine.length > 0} />}
                {!status?.canSignIn && !status?.acceptsKey && (
                  <Badge>Not set up on this server yet</Badge>
                )}
              </div>
              {mine.map((connection) => (
                <ConnectionBlock key={connection.id} connection={connection} />
              ))}
              {status?.acceptsKey && "keyUrl" in gateway && <KeyForm gateway={gateway} again={mine.length > 0} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ConnectButton({ gateway, again }: { gateway: (typeof GATEWAYS)[number]; again: boolean }) {
  const { busy, error, run } = useAction();
  return (
    <div className="grid gap-2">
      <Button
        variant={again ? "quiet" : "primary"}
        disabled={busy}
        onClick={() =>
          run(async () => {
            const { url } = await api<{ url: string }>("POST", `/api/gateways/${gateway.id}/sign-in`, {});
            window.location.assign(url);
          })
        }
        aria-label={`${again ? "Connect again or add another" : "Connect"}: ${gateway.title}`}
      >
        {again ? "Connect again" : `Connect ${gateway.name}`}
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

function KeyForm({ gateway, again }: { gateway: Extract<(typeof GATEWAYS)[number], { keyUrl: string }>; again: boolean }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const { busy, error, onSubmit, clearError } = useSubmit(async (data) => {
    await api("POST", `/api/gateways/${gateway.id}/key`, { key: data.get(`key-${gateway.id}`) });
    form.current?.reset();
    router.refresh();
  });
  const fields = (
    <form ref={form} method="post" onSubmit={onSubmit} onChange={clearError} className="grid gap-3">
      <Field
        id={`key-${gateway.id}`}
        label={`Your ${gateway.name} key`}
        hint={gateway.keyHint}
        type="password"
        // Stops password managers from saving the key as a login.
        autoComplete="new-password"
        spellCheck={false}
        required
      />
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={busy}>
          {busy ? "Checking…" : "Connect"}
        </Button>
        <a href={gateway.keyUrl} target="_blank" rel="noreferrer" className={`text-sm ${textLinkStyles}`}>
          Get a key from {gateway.name}
        </a>
      </div>
    </form>
  );
  if (!again) return fields;
  return (
    <details>
      <summary className="w-fit py-1 text-sm font-medium text-accent">Use a new key</summary>
      <div className="pt-3">{fields}</div>
    </details>
  );
}

const DAY_MS = 86_400_000;

/** Some platforms make people connect again now and then. Shown early, so posts don't stop. */
function ReconnectBy({ at }: { at: string }) {
  const date = new Date(at);
  // The server and the browser can be a minute apart, so the day count may differ by one at midnight.
  const days = Math.ceil((date.getTime() - Date.now()) / DAY_MS);
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" }).format(date);
  if (days <= 0) return <Notice tone="error">Access ran out on {day}. Click Connect again.</Notice>;
  return days <= 7 ? (
    <Notice tone="warning">
      Access runs out on {day}, in {days} {days === 1 ? "day" : "days"}. Click Connect again to keep posting.
    </Notice>
  ) : (
    <p className="text-xs text-muted" suppressHydrationWarning>
      Connect again by {day}.
    </p>
  );
}

function ConnectionBlock({ connection }: { connection: AccountConnection }) {
  const { busy, error, run } = useAction();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <div className="grid grid-cols-1 gap-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-center gap-x-4">
        <span className="min-w-0 truncate text-sm">
          Connected as <span className="font-medium">{connection.label}</span>
          {connection.secretHint && <span className="text-muted"> · key ending in {connection.secretHint}</span>}
        </span>
        <div className="-mr-2 ml-auto flex gap-0.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => api("POST", `/api/account-connections/${connection.id}/check`, {}))}
            aria-label={`Check ${connection.label}`}
            className={actionStyles}
          >
            <Icon name="refresh" /> {busy ? "Checking…" : "Check"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => dialog.current?.showModal()}
            aria-label={`Disconnect ${connection.label}`}
            className={`${actionStyles} hover:text-danger`}
          >
            <Icon name="close" /> Disconnect
          </button>
        </div>
      </div>
      {connection.problem && <Notice tone="error">{connection.problem}</Notice>}
      {connection.reconnectBy && !connection.problem && <ReconnectBy at={connection.reconnectBy} />}
      {error && <Notice tone="error">{error}</Notice>}
      <ul className="grid grid-cols-1 gap-2">
        {connection.accounts.map((account) => (
          <AccountRow key={account.id} account={account} />
        ))}
      </ul>
      <dialog
        ref={dialog}
        aria-label={`Disconnect ${connection.label}?`}
        className={dialogStyles}
      >
        <div className="grid gap-4">
          <p className="text-lg font-semibold break-words">Disconnect {connection.label}?</p>
          <p className="text-sm text-muted">
            Nothing more is posted there, and the saved access is deleted. Posts that are already out stay where they are.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => dialog.current?.close()}>
              Keep it
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                await run(() => api("DELETE", `/api/account-connections/${connection.id}`));
                dialog.current?.close();
              }}
            >
              Disconnect
            </Button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

function AccountRow({ account }: { account: SocialAccount }) {
  const { busy, error, run } = useAction();
  const [active, setActive] = useState(account.active);
  const platform = findPlatform(account.platform)?.name ?? account.platform;
  const save = (changes: object) => run(() => api("PATCH", `/api/accounts/${account.id}`, changes));
  return (
    <li className="grid gap-2 rounded-xl bg-subtle px-3 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex min-w-0 flex-1 basis-48 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={active}
            disabled={busy}
            onChange={async (event) => {
              const wanted = event.target.checked;
              setActive(wanted);
              if (!(await save({ active: wanted }))) setActive(!wanted);
            }}
            className="size-4 shrink-0"
          />
          <span className="min-w-0 truncate">
            {account.name} <span className="font-normal text-muted">{platform}</span>
          </span>
        </label>
        {account.formats.length > 1 && (
          <select
            aria-label={`What to post to ${account.name} on ${platform}`}
            defaultValue={account.format}
            disabled={busy}
            onChange={(event) => save({ format: event.target.value })}
            className={`${inputStyles} min-h-9 sm:w-40`}
          >
            {account.formats.map((format) => (
              <option key={format} value={format}>
                {formatNames[format]}
              </option>
            ))}
          </select>
        )}
        {account.platform === "youtube" && (
          <select
            aria-label={`Who can see videos on ${account.name}`}
            defaultValue={account.privacy}
            disabled={busy}
            onChange={(event) => save({ privacy: event.target.value })}
            className={`${inputStyles} sm:w-40`}
          >
            {PRIVACY_LEVELS.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
      </div>
      {account.platform === "instagram" && account.formats.length === 1 && (
        <p className="text-xs text-muted">Posts the short video as a Reel. Image cards need this app to have a public web address.</p>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </li>
  );
}
