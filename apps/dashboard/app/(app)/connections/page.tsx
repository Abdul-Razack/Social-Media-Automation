import type { Metadata } from "next";
import { getConnections } from "@/lib/server";
import { AddConnection } from "./add-connection";
import { ConnectionList } from "./connection-list";
import { TryIt } from "./try-it";

export const metadata: Metadata = { title: "Connections" };

export default async function ConnectionsPage() {
  const connections = await getConnections();
  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Connections</h1>
        <p className="max-w-prose text-muted">
          These AI keys write your posts. If the first one fails, the next one takes over. Keys are encrypted
          before they're saved, and only the last 4 characters are shown again.
        </p>
      </div>
      <ConnectionList connections={connections} />
      {connections.length > 0 && <TryIt />}
      <AddConnection />
    </>
  );
}
