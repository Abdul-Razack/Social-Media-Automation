import { randomUUID } from "node:crypto";
import { and, eq, schema, type Db } from "@social/db";
import type { Vault } from "@social/vault";
import { secretContext } from "./connections.ts";

const { connections } = schema;
const PROVIDER = "github";
// One token per user: the unique (user, provider, external ID) key keeps it that way.
const EXTERNAL_ID = "token";

/** A problem with the token the user can fix. The message is shown to them. */
export class GithubTokenError extends Error {
  override name = "GithubTokenError";
  constructor(message: string, readonly statusCode = 400) {
    super(message);
  }
}

/**
 * A user's own GitHub token, kept encrypted like their AI keys. It only raises
 * GitHub's limit when their repos are read: private repos are still refused.
 */
export function createGithubTokenStore({
  db,
  vault,
  apiUrl,
  fetch: fetchImpl = fetch,
}: {
  db: Db;
  vault: Vault;
  apiUrl: string;
  fetch?: typeof fetch;
}) {
  const mine = (userId: string) =>
    and(eq(connections.userId, userId), eq(connections.type, "source"), eq(connections.provider, PROVIDER));

  /** Asks GitHub, with the token. Throws a readable error if GitHub refuses it. */
  async function ask(token: string, path: string, refused: string) {
    let response: Response;
    try {
      response = await fetchImpl(`${apiUrl}${path}`, {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "x-github-api-version": "2026-03-10",
        },
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
    } catch {
      throw new GithubTokenError("Can't reach GitHub right now. Try again in a minute.", 503);
    }
    if (response.status === 401) throw new GithubTokenError(refused);
    if (!response.ok) throw new GithubTokenError("GitHub didn't answer as expected. Try again in a minute.", 503);
    return response.json().catch(() => null) as Promise<unknown>;
  }

  async function whoIs(token: string) {
    const body = (await ask(token, "/user", "GitHub didn't accept this token. Copy it again, or create a new one.")) as {
      login?: unknown;
    } | null;
    return typeof body?.login === "string" ? body.login : "GitHub";
  }

  const store = {
    async get(userId: string) {
      const [row] = await db
        .select({ id: connections.id, encryptedSecret: connections.encryptedSecret })
        .from(connections)
        .where(mine(userId));
      return row ? vault.decrypt(row.encryptedSecret, secretContext(userId, row.id)) : undefined;
    },

    /** What the page may show: never the token itself. */
    async status(userId: string) {
      const [row] = await db
        .select({ login: connections.label, hint: connections.secretHint, savedAt: connections.updatedAt })
        .from(connections)
        .where(mine(userId));
      return row ?? null;
    },

    async save(userId: string, token: string) {
      const login = await whoIs(token);
      const [known] = await db.select({ id: connections.id }).from(connections).where(mine(userId));
      const id = known?.id ?? randomUUID();
      const values = {
        label: login,
        encryptedSecret: vault.encrypt(token, secretContext(userId, id)),
        secretHint: token.slice(-4),
        status: "working" as const,
        lastError: null,
        lastTestedAt: new Date(),
      };
      if (known) await db.update(connections).set({ ...values, updatedAt: new Date() }).where(eq(connections.id, id));
      else await db.insert(connections).values({ id, userId, type: "source", provider: PROVIDER, externalId: EXTERNAL_ID, ...values });
      return { login, hint: values.secretHint };
    },

    /** The repos the token can open, most recently changed first. Null without a token. */
    async repos(userId: string) {
      const [token, saved] = await Promise.all([store.get(userId), store.status(userId)]);
      if (!token) return null;
      const body = await ask(
        token,
        `/user/repos?${new URLSearchParams({ per_page: "100", sort: "pushed" })}`,
        "GitHub no longer accepts your token. Save a new one.",
      );
      if (!Array.isArray(body)) return [];
      return (body as GithubRepo[])
        .filter((repo) => typeof repo?.full_name === "string")
        .map((repo) => ({
          name: repo.full_name,
          private: repo.private === true,
          description: typeof repo.description === "string" ? repo.description.slice(0, 300) : null,
          pushedAt: repo.pushed_at ?? null,
          // Repos the token's owner made are their own work, so posts may say "I".
          mine: repo.owner?.login?.toLowerCase() === saved?.login.toLowerCase(),
          fork: repo.fork === true,
          archived: repo.archived === true,
          // GitHub gives 0 for a repo with nothing pushed yet.
          empty: repo.size === 0,
        }));
    },

    async remove(userId: string) {
      await db.delete(connections).where(mine(userId));
    },
  };
  return store;
}

interface GithubRepo {
  full_name: string;
  private?: boolean;
  description?: string | null;
  pushed_at?: string | null;
  owner?: { login?: string };
  fork?: boolean;
  archived?: boolean;
  size?: number;
}

export type GithubTokenStore = ReturnType<typeof createGithubTokenStore>;
