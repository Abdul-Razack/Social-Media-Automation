import type { Metadata } from "next";
import { getAccounts, getConnections } from "@/lib/server";
import { AddConnection } from "./add-connection";
import { ConnectionList } from "./connection-list";
import { SocialAccounts } from "./social-accounts";
import { TryIt } from "./try-it";

export const metadata: Metadata = { title: "Connections" };

const single = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);

export default async function ConnectionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [query, keys, accounts] = await Promise.all([searchParams, getConnections(), getAccounts()]);
  const result = single(query.result);
  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Connections</h1>
        <p className="max-w-prose text-muted">
          The accounts your posts go to, and the AI keys that write them. Everything is encrypted before it&apos;s saved.
        </p>
      </div>
      <SocialAccounts {...accounts} result={result ? { gateway: single(query.gateway), result } : undefined} />
      <section aria-labelledby="keys-heading" className="grid grid-cols-1 gap-4">
        <div className="grid gap-1">
          <h2 id="keys-heading" className="text-lg font-semibold">
            What writes your posts
          </h2>
          <p className="max-w-prose text-sm text-muted">
            If the first AI key fails, the next one takes over. Only the last 4 characters of a key are shown again.
          </p>
        </div>
        <ConnectionList connections={keys} />
        {keys.length > 0 && <TryIt />}
        <AddConnection />
      </section>
    </>
  );
}
