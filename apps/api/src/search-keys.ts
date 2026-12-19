import { randomUUID } from "node:crypto";
import { and, eq, schema, type Db } from "@social/db";
import { WEB_SEARCH_SERVICES, type WebSearchService } from "@social/sources/catalog";
import type { Vault } from "@social/vault";
import { secretContext } from "./connections.ts";

const { connections } = schema;
const PROVIDER = "search";
// One web search key per user: the unique (user, provider, external ID) key keeps it that way.
const EXTERNAL_ID = "key";

/** A problem with the key the user can fix. The message is shown to them. */
export class SearchKeyError extends Error {
  override name = "SearchKeyError";
  constructor(message: string, readonly statusCode = 400) {
    super(message);
  }
}

const isService = (value: string | null): value is WebSearchService => WEB_SEARCH_SERVICES.some(({ id }) => id === value);

/** A user's own key for a web search service, kept encrypted like their AI keys. */
export function createSearchKeyStore({
  db,
  vault,
  check,
}: {
  db: Db;
  vault: Vault;
  /** Tries the key with one search. Throws SearchKeyError if the service refuses it. */
  check: (service: WebSearchService, key: string) => Promise<void>;
}) {
  const mine = (userId: string) =>
    and(eq(connections.userId, userId), eq(connections.type, "source"), eq(connections.provider, PROVIDER));

  return {
    async get(userId: string): Promise<{ service: WebSearchService; key: string } | undefined> {
      const [row] = await db
        .select({ id: connections.id, service: connections.label, encryptedSecret: connections.encryptedSecret })
        .from(connections)
        .where(mine(userId));
      if (!row || !isService(row.service)) return undefined;
      return { service: row.service, key: vault.decrypt(row.encryptedSecret, secretContext(userId, row.id)) };
    },

    /** What the page may show: never the key itself. */
    async status(userId: string) {
      const [row] = await db
        .select({ service: connections.label, hint: connections.secretHint, savedAt: connections.updatedAt })
        .from(connections)
        .where(mine(userId));
      return row && isService(row.service) ? row : null;
    },

    async save(userId: string, service: WebSearchService, key: string) {
      await check(service, key);
      const [known] = await db.select({ id: connections.id }).from(connections).where(mine(userId));
      const id = known?.id ?? randomUUID();
      const values = {
        label: service,
        encryptedSecret: vault.encrypt(key, secretContext(userId, id)),
        secretHint: key.slice(-4),
        status: "working" as const,
        lastError: null,
        lastTestedAt: new Date(),
      };
      if (known) await db.update(connections).set({ ...values, updatedAt: new Date() }).where(eq(connections.id, id));
      else await db.insert(connections).values({ id, userId, type: "source", provider: PROVIDER, externalId: EXTERNAL_ID, ...values });
      return { service, hint: values.secretHint };
    },

    async remove(userId: string) {
      await db.delete(connections).where(mine(userId));
    },
  };
}

export type SearchKeyStore = ReturnType<typeof createSearchKeyStore>;
