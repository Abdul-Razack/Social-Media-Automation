import type { Metadata } from "next";
import { getConnections, requireUser } from "@/lib/server";
import { AddConnection } from "./add-connection";
import { ConnectionList } from "./connection-list";

export const metadata: Metadata = { title: "Connections" };

export default async function ConnectionsPage() {
  const [user, connections] = await Promise.all([requireUser(), getConnections()]);
  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Connections</h1>
        <p className="max-w-prose text-muted">
          Your AI keys are encrypted before they're saved. After that, only the last 4 characters are shown.
        </p>
      </div>
      <ConnectionList connections={connections} timeZone={user.timeZone} />
      <AddConnection />
    </>
  );
}
