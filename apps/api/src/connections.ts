import { randomUUID } from "node:crypto";
import { and, asc, eq, schema, sql, type Db } from "@social/db";
import { AI_ERROR_MESSAGES, findProvider, keyWasAccepted, type AiErrorKind } from "@social/providers";
import type { Vault } from "@social/vault";

const { aiRoutes, connections } = schema;
const TASK = "write";

/** The only columns that may leave the server. The encrypted secret is not one of them. */
const publicColumns = {
  id: connections.id,
  type: connections.type,
  provider: connections.provider,
  label: connections.label,
  model: connections.model,
  secretHint: connections.secretHint,
  status: connections.status,
  lastError: connections.lastError,
  lastTestedAt: connections.lastTestedAt,
  createdAt: connections.createdAt,
};

export const secretContext = (userId: string, connectionId: string) => `${userId}:${connectionId}`;

const withMessage = <T extends { lastError: string | null; model: string | null; provider: string }>({
  lastError,
  ...row
}: T) => ({
  ...row,
  model: row.model ?? findProvider(row.provider)?.model ?? null,
  problem: lastError ? (AI_ERROR_MESSAGES[lastError as AiErrorKind] ?? null) : null,
});

/** What a call tells us about the connection itself, apart from the text it produced. */
function healthAfter(error: AiErrorKind | null) {
  // Refusing one topic or stopping early says nothing bad about the key.
  if (error === null || error === "blocked" || error === "incomplete") {
    return { status: "working" as const, lastError: null };
  }
  if (keyWasAccepted(error)) return { status: "working" as const, lastError: error };
  if (error === "invalid_key" || error === "no_access" || error === "model_unavailable") {
    return { status: "failed" as const, lastError: error };
  }
  // An outage: keep the last known status.
  return { lastError: error };
}

/** Every function needs the user's ID, so no query can run without an owner. */
export function createConnectionStore(db: Db, vault: Vault) {
  const owned = (userId: string, id: string) =>
    // Accounts to post to are kept in the same table, but have nothing to do with AI.
    and(eq(connections.id, id), eq(connections.userId, userId), eq(connections.type, "ai"));

  /** Locks the user's row, so two changes to the order can't mix. */
  const lockOrder = (tx: Pick<Db, "execute">, userId: string) =>
    tx.execute(sql`select 1 from users where id = ${userId} for update`);

  const store = {
    /** In order of use: the first connection is tried first. */
    async list(userId: string) {
      const rows = await db
        .select(publicColumns)
        .from(connections)
        .leftJoin(
          aiRoutes,
          and(eq(aiRoutes.connectionId, connections.id), eq(aiRoutes.task, TASK)),
        )
        .where(and(eq(connections.userId, userId), eq(connections.type, "ai")))
        .orderBy(asc(aiRoutes.position), asc(connections.createdAt));
      return rows.map(withMessage);
    },

    async create(userId: string, input: { provider: string; label: string; secret: string }) {
      const id = randomUUID();
      return db.transaction(async (tx) => {
        await lockOrder(tx, userId);
        const [created] = await tx
          .insert(connections)
          .values({
            id,
            userId,
            type: "ai",
            provider: input.provider,
            label: input.label,
            encryptedSecret: vault.encrypt(input.secret, secretContext(userId, id)),
            secretHint: input.secret.slice(-4),
          })
          .returning(publicColumns);
        const [last] = await tx
          .select({ next: sql<number>`coalesce(max(${aiRoutes.position}) + 1, 0)::int` })
          .from(aiRoutes)
          .where(and(eq(aiRoutes.userId, userId), eq(aiRoutes.task, TASK)));
        await tx
          .insert(aiRoutes)
          .values({ userId, task: TASK, connectionId: id, position: last!.next });
        return withMessage(created!);
      });
    },

    async remove(userId: string, id: string) {
      const removed = await db
        .delete(connections)
        .where(owned(userId, id))
        .returning({ id: connections.id });
      return removed.length > 0;
    },

    /** Moves a connection to the front. The others keep their order behind it. */
    async useFirst(userId: string, id: string) {
      return db.transaction(async (tx) => {
        await lockOrder(tx, userId);
        const mine = and(eq(aiRoutes.userId, userId), eq(aiRoutes.task, TASK));
        const routes = await tx
          .select({ id: aiRoutes.connectionId })
          .from(aiRoutes)
          .where(mine)
          .orderBy(asc(aiRoutes.position));
        if (!routes.some((route) => route.id === id)) return false;
        const order = [id, ...routes.map((route) => route.id).filter((other) => other !== id)];
        for (const [position, connectionId] of order.entries()) {
          await tx
            .update(aiRoutes)
            .set({ position })
            .where(and(mine, eq(aiRoutes.connectionId, connectionId)));
        }
        return true;
      });
    },

    /** The old test result was about another model, so it's cleared. */
    async setModel(userId: string, id: string, model: string) {
      const [row] = await db
        .update(connections)
        .set({ model, status: "untested", lastError: null, lastTestedAt: null })
        .where(owned(userId, id))
        .returning(publicColumns);
      return row ? withMessage(row) : null;
    },

    async recordResult(userId: string, id: string, error: AiErrorKind | null) {
      const [row] = await db
        .update(connections)
        .set({ ...healthAfter(error), lastTestedAt: new Date() })
        .where(owned(userId, id))
        .returning(publicColumns);
      return row ? withMessage(row) : null;
    },

    /** For server code that calls a provider. Never return the result to a browser. */
    async revealSecret(userId: string, id: string) {
      const [row] = await db
        .select({ encryptedSecret: connections.encryptedSecret })
        .from(connections)
        .where(owned(userId, id));
      return row ? vault.decrypt(row.encryptedSecret, secretContext(userId, id)) : null;
    },
  };
  return store;
}

export type ConnectionStore = ReturnType<typeof createConnectionStore>;
export type PublicConnection = Awaited<ReturnType<ConnectionStore["list"]>>[number];
