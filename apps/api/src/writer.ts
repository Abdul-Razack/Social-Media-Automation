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
}

export interface Skipped {
  label: string;
  kind: AiErrorKind;
  message: string;
}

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
  ) {
    const generate = clients[connection.provider];
    if (!generate) throw new AiError("model_unavailable");
    const apiKey = await store.revealSecret(userId, connection.id);
    // Deleted in the moment between listing and using it.
    if (!apiKey) throw new AiError("invalid_key");
    const timeout = AbortSignal.timeout(attemptTimeoutMs);
    return generate({
      ...request,
      apiKey,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  }

  return {
    async write(userId: string, request: WriteRequest, writeOptions: WriteOptions = {}) {
      const { retries = 1, retryDelayMs = 1000, signal } = writeOptions;
      const connections = (await store.list(userId)).filter((c) => c.type === "ai");
      if (connections.length === 0) throw new NoAiConnectionError();

      const skipped: Skipped[] = [];
      for (const connection of connections) {
        for (let attempt = 0; ; attempt++) {
          try {
            const result = await callOnce(userId, connection, request, writeOptions);
            await store.recordResult(userId, connection.id, null);
            return {
              ...result,
              connectionId: connection.id,
              label: connection.label,
              model: findProvider(connection.provider)?.modelName ?? connection.provider,
              skipped,
            };
          } catch (error) {
            if (!(error instanceof AiError)) throw error;
            if (error.kind === "unavailable" && attempt < retries && !signal?.aborted) {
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
