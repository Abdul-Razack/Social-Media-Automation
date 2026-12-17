import { randomUUID } from "node:crypto";
import { and, desc, eq, schema, type Db } from "@social/db";
import type { Vault } from "@social/vault";

const { connections } = schema;

/** The only columns that may leave the server. The encrypted secret is not one of them. */
const publicColumns = {
  id: connections.id,
  type: connections.type,
  provider: connections.provider,
  label: connections.label,
  secretHint: connections.secretHint,
  status: connections.status,
  lastTestedAt: connections.lastTestedAt,
  createdAt: connections.createdAt,
};

const secretContext = (userId: string, connectionId: string) => `${userId}:${connectionId}`;

/** Every function needs the user's ID, so no query can run without an owner. */
export function createConnectionStore(db: Db, vault: Vault) {
  return {
    list(userId: string) {
      return db
        .select(publicColumns)
        .from(connections)
        .where(eq(connections.userId, userId))
        .orderBy(desc(connections.createdAt));
    },

    async create(
      userId: string,
      input: { type: "ai"; provider: string; label: string; secret: string },
    ) {
      const id = randomUUID();
      const [created] = await db
        .insert(connections)
        .values({
          id,
          userId,
          type: input.type,
          provider: input.provider,
          label: input.label,
          encryptedSecret: vault.encrypt(input.secret, secretContext(userId, id)),
          secretHint: input.secret.slice(-4),
        })
        .returning(publicColumns);
      return created!;
    },

    async remove(userId: string, id: string) {
      const removed = await db
        .delete(connections)
        .where(and(eq(connections.id, id), eq(connections.userId, userId)))
        .returning({ id: connections.id });
      return removed.length > 0;
    },

    /** For server code that calls a provider. Never return the result to a browser. */
    async revealSecret(userId: string, id: string) {
      const [row] = await db
        .select({ encryptedSecret: connections.encryptedSecret })
        .from(connections)
        .where(and(eq(connections.id, id), eq(connections.userId, userId)));
      return row ? vault.decrypt(row.encryptedSecret, secretContext(userId, id)) : null;
    },
  };
}

export type ConnectionStore = ReturnType<typeof createConnectionStore>;
