import type { Metadata } from "next";
import { AddConnection } from "@/components/keys/add-connection";
import { ConnectionList } from "@/components/keys/connection-list";
import { TryIt } from "@/components/keys/try-it";
import { WebSearchKey } from "@/components/keys/web-search-key";
import { Card } from "@/components/ui";
import { getConnections, getSearchKey } from "@/lib/server";

export const metadata: Metadata = { title: "AI keys" };

export default async function AiKeysPage() {
  const [keys, searchKey] = await Promise.all([getConnections(), getSearchKey()]);
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="grid gap-6">
        <Card
          icon="key"
          title="Your AI keys"
          description="If the first key fails, the next one takes over. Keys are encrypted, and only their last 4 characters are shown again."
        >
          <ConnectionList connections={keys} />
        </Card>
        {keys.length > 0 && <TryIt />}
        <WebSearchKey searchKey={searchKey} />
      </div>
      <AddConnection />
    </div>
  );
}
