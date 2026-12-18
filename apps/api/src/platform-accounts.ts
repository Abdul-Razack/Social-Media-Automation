import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, gt, notInArray, schema, sql, type Db } from "@social/db";
import {
  GATEWAYS, PLATFORM_ERROR_MESSAGES, PlatformError, type GatewayId, type Identity, type PlatformErrorKind, type Tokens,
} from "@social/platforms";
import type { Vault } from "@social/vault";
import { secretContext } from "./connections.ts";
import { PostRequestError } from "./posts.ts";
import { formatsFor, type PublishSetup } from "./publish-settings.ts";

const { accounts, connections, signIns } = schema;
type Account = typeof accounts.$inferSelect;
type Options = Account["options"];

/** Renewed a little early, so it doesn't run out halfway through a post. */
const RENEW_EARLY_MS = 5 * 60_000;
const RENEWED_BY_HAND: string[] = GATEWAYS.filter((gateway) => "renewedByHand" in gateway).map(({ id }) => id);
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const random = () => randomBytes(32).toString("base64url");

/** The places a user's posts can go to. Every function needs the user's ID, so no query can run without an owner. */
export function createAccountStore({ db, vault, setup }: { db: Db; vault: Vault; setup: PublishSetup }) {
  const findGateway = (id: string) => setup.gateways.find((gateway) => gateway.id === id);
  const ownedConnection = (userId: string, id: string) =>
    and(eq(connections.id, id), eq(connections.userId, userId), eq(connections.type, "platform"));
  const redirectUri = (gateway: GatewayId) => `${setup.appUrl}/api/gateways/${gateway}/callback`;

  const toPublic = ({ id, platform, name, active, options }: Account) => ({
    id, platform, name, active, ...options, formats: formatsFor(platform, setup.appUrl),
  });

  /** Saves who connected and what they can post to. Connecting again updates what's there. */
  async function save(userId: string, gateway: GatewayId, tokens: Tokens, identity: Identity, typedKey: boolean) {
    await db.transaction(async (tx) => {
      // One connection at a time for each user, so two tabs can't both create it.
      await tx.execute(sql`select 1 from users where id = ${userId} for update`);
      const [known] = await tx
        .select({ id: connections.id })
        .from(connections)
        .where(and(eq(connections.userId, userId), eq(connections.provider, gateway), eq(connections.externalId, identity.id)));
      const id = known?.id ?? randomUUID();
      const values = {
        label: identity.name.slice(0, 100),
        encryptedSecret: vault.encrypt(JSON.stringify({ access: tokens.accessToken, refresh: tokens.refreshToken }), secretContext(userId, id)),
        secretHint: typedKey ? tokens.accessToken.slice(-4) : "",
        expiresAt: tokens.expiresAt ?? null,
        status: "working" as const, lastError: null, lastTestedAt: new Date(),
      };
      if (known) await tx.update(connections).set(values).where(ownedConnection(userId, id));
      else await tx.insert(connections).values({ id, userId, type: "platform", provider: gateway, externalId: identity.id, ...values });
      await saveAccounts(tx, userId, id, identity);
    });
  }

  async function saveAccounts(tx: Pick<Db, "select" | "insert" | "update" | "delete">, userId: string, connectionId: string, identity: Identity) {
    const kept: string[] = [];
    for (const found of identity.accounts) {
      const [known] = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.platform, found.platform), eq(accounts.externalId, found.externalId)));
      const id = known?.id ?? randomUUID();
      kept.push(id);
      const values = {
        connectionId, name: found.name.slice(0, 200), details: found.details ?? {},
        encryptedToken: found.token ? vault.encrypt(found.token, secretContext(userId, id)) : null,
      };
      if (known) {
        await tx.update(accounts).set(values).where(eq(accounts.id, id));
        continue;
      }
      const alone = identity.accounts.filter(({ platform }) => platform === found.platform).length === 1;
      await tx.insert(accounts).values({
        id, userId, platform: found.platform, externalId: found.externalId, ...values,
        options: { format: formatsFor(found.platform, setup.appUrl)[0]!, privacy: "public" },
        // With several, the user chooses, so nothing lands on a client's Page by surprise.
        active: alone,
      });
    }
    await tx
      .delete(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.connectionId, connectionId), notInArray(accounts.id, kept)));
  }

  async function recordProblem(userId: string, connectionId: string, kind: PlatformErrorKind | null) {
    const failed = kind === "reconnect" || kind === "no_access" || kind === "no_accounts";
    await db
      .update(connections)
      .set({ lastError: kind, lastTestedAt: new Date(), ...(kind === null ? { status: "working" as const } : failed ? { status: "failed" as const } : {}) })
      .where(ownedConnection(userId, connectionId));
  }

  /** The key to call a platform with. Renews it first if it's about to run out. */
  async function accessToken(userId: string, connectionId: string) {
    return db.transaction(async (tx) => {
      // Only one at a time: using the same renewal key twice makes Buffer disconnect the user.
      const [row] = await tx.select().from(connections).where(ownedConnection(userId, connectionId)).for("update");
      if (!row) throw new PlatformError("reconnect");
      const stored = JSON.parse(vault.decrypt(row.encryptedSecret, secretContext(userId, row.id))) as { access: string; refresh?: string };
      if (!row.expiresAt || row.expiresAt.getTime() - RENEW_EARLY_MS > Date.now()) return stored.access;
      const gateway = findGateway(row.provider);
      if (!stored.refresh || !gateway?.refresh) throw new PlatformError("reconnect");
      const fresh = await gateway.refresh(stored.refresh);
      await tx
        .update(connections)
        .set({
          encryptedSecret: vault.encrypt(
            JSON.stringify({ access: fresh.accessToken, refresh: fresh.refreshToken ?? stored.refresh }), secretContext(userId, row.id),
          ),
          expiresAt: fresh.expiresAt ?? null,
        })
        .where(ownedConnection(userId, connectionId));
      return fresh.accessToken;
    });
  }

  return {
    recordProblem,

    gateways: () => setup.gateways.map(({ id, signIn, acceptsKey }) => ({ id, canSignIn: Boolean(signIn), acceptsKey })),

    async list(userId: string) {
      const [rows, found] = await Promise.all([
        db
          .select()
          .from(connections)
          .where(and(eq(connections.userId, userId), eq(connections.type, "platform")))
          .orderBy(asc(connections.createdAt)),
        db.select().from(accounts).where(eq(accounts.userId, userId)).orderBy(asc(accounts.createdAt), asc(accounts.name)),
      ]);
      return rows.map(({ id, provider, label, secretHint, status, lastError, expiresAt }) => ({
        id, gateway: provider, label, secretHint, status,
        // Only where the user has to connect again by hand. Elsewhere it renews by itself.
        reconnectBy: RENEWED_BY_HAND.includes(provider) ? expiresAt : null,
        problem: lastError ? (PLATFORM_ERROR_MESSAGES[lastError as PlatformErrorKind] ?? null) : null,
        accounts: found.filter((account) => account.connectionId === id).map(toPublic),
      }));
    },

    /** The platform's own page where the user logs in and allows access. */
    async startSignIn(userId: string, gatewayId: GatewayId) {
      const gateway = findGateway(gatewayId);
      if (!gateway?.signIn) throw new PostRequestError("This isn't set up on this server yet.");
      const [state, verifier] = [random(), random()];
      const stateHash = hash(state);
      await db.insert(signIns).values({
        stateHash, userId, gateway: gatewayId, encryptedVerifier: vault.encrypt(verifier, stateHash),
        expiresAt: new Date(Date.now() + setup.limits.signInMinutes * 60_000),
      });
      return gateway.signIn.url({ state, challenge: hash(verifier), redirectUri: redirectUri(gatewayId) });
    },

    /** False if this user didn't start this sign-in, or it's too old. Otherwise another person's account could be slipped in. */
    async finishSignIn(userId: string, gatewayId: GatewayId, { state, code }: { state: string; code?: string }) {
      const [started] = await db
        .delete(signIns)
        .where(
          and(eq(signIns.stateHash, hash(state)), eq(signIns.userId, userId), eq(signIns.gateway, gatewayId), gt(signIns.expiresAt, new Date())),
        )
        .returning();
      const gateway = findGateway(gatewayId);
      if (!started || !gateway?.signIn || !code) return false;
      const tokens = await gateway.signIn.exchange({
        code, verifier: vault.decrypt(started.encryptedVerifier, started.stateHash), redirectUri: redirectUri(gatewayId),
      });
      await save(userId, gatewayId, tokens, await gateway.identify(tokens.accessToken), false);
      return true;
    },

    async connectKey(userId: string, gatewayId: GatewayId, key: string) {
      const gateway = findGateway(gatewayId);
      if (!gateway?.acceptsKey) throw new PostRequestError("Use the Connect button for this one.");
      await save(userId, gatewayId, { accessToken: key }, await gateway.identify(key), true);
    },

    /** Looks again at what this connection can post to. Null if it isn't theirs. */
    async check(userId: string, connectionId: string) {
      const [row] = await db.select({ provider: connections.provider }).from(connections).where(ownedConnection(userId, connectionId));
      const gateway = row && findGateway(row.provider);
      if (!gateway) return false;
      try {
        const identity = await gateway.identify(await accessToken(userId, connectionId));
        await db.transaction((tx) => saveAccounts(tx, userId, connectionId, identity));
        await recordProblem(userId, connectionId, null);
      } catch (error) {
        if (!(error instanceof PlatformError)) throw error;
        await recordProblem(userId, connectionId, error.kind);
      }
      return true;
    },

    async update(userId: string, id: string, { active, ...options }: Partial<Options> & { active?: boolean }) {
      return db.transaction(async (tx) => {
        const owned = and(eq(accounts.id, id), eq(accounts.userId, userId));
        const [account] = await tx.select().from(accounts).where(owned).for("update");
        if (!account) return null;
        if (options.format && !formatsFor(account.platform, setup.appUrl).includes(options.format)) {
          throw new PostRequestError(
            account.platform === "instagram" ? PLATFORM_ERROR_MESSAGES.needs_public_address : "This platform doesn't take that.",
          );
        }
        const [row] = await tx
          .update(accounts)
          .set({ active: active ?? account.active, options: { ...account.options, ...options } })
          .where(owned)
          .returning();
        return toPublic(row!);
      });
    },

    /** Forgets the keys. What was already posted stays on the platform. */
    async disconnect(userId: string, connectionId: string) {
      const removed = await db.delete(connections).where(ownedConnection(userId, connectionId)).returning({ id: connections.id });
      return removed.length > 0;
    },

    // --- For the worker. ---

    async find(userId: string, id: string) {
      const [row] = await db.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
      return row ?? null;
    },

    async findByPlatform(userId: string, platform: string, externalId: string) {
      const [row] = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.platform, platform), eq(accounts.externalId, externalId)));
      return row ?? null;
    },

    async publishWith(userId: string, account: Account) {
      const [row] = await db
        .select({ provider: connections.provider })
        .from(connections)
        .where(ownedConnection(userId, account.connectionId));
      const gateway = row && findGateway(row.provider);
      if (!gateway) throw new PlatformError("reconnect");
      const token = account.encryptedToken
        ? vault.decrypt(account.encryptedToken, secretContext(userId, account.id))
        : await accessToken(userId, account.connectionId);
      return { gateway, token };
    },
  };
}

export type AccountStore = ReturnType<typeof createAccountStore>;
