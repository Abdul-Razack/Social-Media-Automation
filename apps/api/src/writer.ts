import { setTimeout as wait } from "node:timers/promises";
import { AiError, findProvider, type AiClients, type AiErrorKind } from "@social/providers";
import type { ConnectionStore, PublicConnection } from "./connections.ts";

export interface WriteRequest {
  system?: string;
  prompt: string;
  maxOutputTokens?: number;
}

export interface WriteOptions {
  /** Gives up on one connection after this long, then tries the next. */
  attemptTimeoutMs?: number;
  /** Stops everything, for example when a person is waiting for the page. */
  signal?: AbortSignal;
  /** How often to try the same connection again during a short outage. */
  retries?: number;
  retryDelayMs?: number;
  /** For small jobs a person waits for: starts with the provider's fast model, and keeps the chosen one as the backup. */
  fast?: boolean;
}

export interface Skipped {
  label: string;
  kind: AiErrorKind;
  message: string;
}

/** Worth trying the provider's fast model for: the key works, the chosen model doesn't right now. */
const BUSY: AiErrorKind[] = ["quota", "rate_limited", "unavailable", "model_unavailable"];

export class NoAiConnectionError extends Error {
  override name = "NoAiConnectionError";
  constructor() {
    super("Add an AI key first.");
  }
}

export class AllConnectionsFailedError extends Error {
  override name = "AllConnectionsFailedError";
  constructor(readonly skipped: Skipped[]) {
    super(
      `None of your keys could write this. ${skipped.map((s) => `${s.label}: ${s.message}`).join(" ")}`,
    );
  }
}

/** Writes text with the user's own AI keys, moving to the next key when one fails. */
export function createWriter(options: {
  store: ConnectionStore;
  clients: AiClients;
  onFailure?: (details: { connectionId: string; provider: string; kind: AiErrorKind }) => void;
}) {
  const { store, clients } = options;

  async function callOnce(
    userId: string,
    connection: PublicConnection,
    request: WriteRequest,
    { attemptTimeoutMs = 60_000, signal }: WriteOptions,
    model = connection.model,
  ) {
    const client = clients[connection.provider];
    if (!client || !model) throw new AiError("model_unavailable");
    const apiKey = await store.revealSecret(userId, connection.id);
    // Deleted in the moment between listing and using it.
    if (!apiKey) throw new AiError("invalid_key");
    const timeout = AbortSignal.timeout(attemptTimeoutMs);
    return client.generate({
      ...request,
      apiKey,
      model,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  }

  return {
    async write(userId: string, request: WriteRequest, writeOptions: WriteOptions = {}) {
      const { retries = 1, retryDelayMs = 1000, signal, fast = false } = writeOptions;
      const connections = (await store.list(userId)).filter((c) => c.type === "ai");
      if (connections.length === 0) throw new NoAiConnectionError();

      const skipped: Skipped[] = [];
      for (const connection of connections) {
        const fastModel = findProvider(connection.provider)?.fastModel ?? null;
        const first = fast && fastModel ? fastModel : connection.model;
        const other = first === fastModel ? connection.model : fastModel;
        const backup = other && other !== first ? other : null;
        let model = first;
        for (let attempt = 0; ; attempt++) {
          try {
            const result = await callOnce(userId, connection, request, writeOptions, model);
            await store.recordResult(userId, connection.id, null);
            return {
              ...result,
              connectionId: connection.id,
              label: connection.label,
              model,
              skipped,
            };
          } catch (error) {
            if (!(error instanceof AiError)) throw error;
            if (signal?.aborted) {
              skipped.push({ label: connection.label, kind: error.kind, message: error.message });
              break;
            }
            // A busy model: the provider's other one answers sooner than another try.
            if (backup && model !== backup && BUSY.includes(error.kind)) {
              model = backup;
              continue;
            }
            if (error.kind === "unavailable" && attempt < retries && !backup) {
              // A random extra delay stops many jobs from retrying at the same moment.
              await wait(retryDelayMs * (1 + Math.random()));
              continue;
            }
            await store.recordResult(userId, connection.id, error.kind);
            options.onFailure?.({
              connectionId: connection.id,
              provider: connection.provider,
              kind: error.kind,
            });
            skipped.push({ label: connection.label, kind: error.kind, message: error.message });
            break;
          }
        }
        if (signal?.aborted) break;
      }
      throw new AllConnectionsFailedError(skipped);
    },

    /** Asks the provider which models this key offers. Throws AiError if it can't say. */
    async listModels(userId: string, connectionId: string) {
      const connection = (await store.list(userId)).find((c) => c.id === connectionId);
      const client = connection && clients[connection.provider];
      const apiKey = client && (await store.revealSecret(userId, connectionId));
      if (!client || !apiKey) return null;
      const models = await client.listModels({ apiKey, signal: AbortSignal.timeout(20_000) });
      return { current: connection.model, models: models.sort((a, b) => a.name.localeCompare(b.name)) };
    },

    /** Sends one tiny request to check a key. Returns null if the connection isn't the user's. */
    async test(userId: string, connectionId: string) {
      const connection = (await store.list(userId)).find((c) => c.id === connectionId);
      if (!connection) return null;
      let kind: AiErrorKind | null = null;
      try {
        await callOnce(
          userId,
          connection,
          { prompt: "Reply with the single word: ready", maxOutputTokens: 1024 },
          { attemptTimeoutMs: 20_000 },
        );
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        kind = error.kind;
      }
      return store.recordResult(userId, connectionId, kind);
    },
  };
}

export type Writer = ReturnType<typeof createWriter>;
