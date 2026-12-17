import { AiError, type AiErrorKind } from "./errors.ts";

export interface GenerateRequest {
  apiKey: string;
  model: string;
  system?: string;
  prompt: string;
  /** Includes the model's hidden thinking, so keep it well above the text length. */
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export interface GenerateResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export type Generate = (request: GenerateRequest) => Promise<GenerateResult>;

export interface AiModel {
  id: string;
  name: string;
}

export interface AiClient {
  generate: Generate;
  /** The models this key can write with, as the provider lists them now. */
  listModels: (request: { apiKey: string; signal?: AbortSignal }) => Promise<AiModel[]>;
}

/**
 * Models differ in which extra settings they accept, and that changes often.
 * So try with them, and leave them out if the model refuses.
 */
export async function withOptionalSettings<T>(send: (useSettings: boolean) => Promise<T>) {
  try {
    return await send(true);
  } catch (error) {
    if (error instanceof AiError && error.kind === "bad_request") return send(false);
    throw error;
  }
}

export const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
const TIMEOUT_MS = 60_000;

/** Calls a provider and turns every failure into an AiError. Sends JSON if there is a body. */
export async function callJson(options: {
  url: string;
  headers: Record<string, string>;
  body?: object;
  signal?: AbortSignal;
  classify: (status: number, body: unknown) => AiErrorKind | undefined;
}): Promise<unknown> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let status: number;
  let body: unknown;
  try {
    const response = await fetch(options.url, {
      method: options.body ? "POST" : "GET",
      headers: { ...(options.body && { "content-type": "application/json" }), ...options.headers },
      body: options.body && JSON.stringify(options.body),
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      // A redirect could carry the key to another address.
      redirect: "error",
    });
    status = response.status;
    body = await response.json().catch(() => null);
  } catch {
    throw new AiError("unavailable");
  }
  if (status >= 200 && status < 300) return body;
  throw new AiError(options.classify(status, body) ?? classifyStatus(status), status);
}

function classifyStatus(status: number): AiErrorKind {
  if (status === 401) return "invalid_key";
  if (status === 402) return "quota";
  if (status === 403) return "no_access";
  if (status === 404) return "model_unavailable";
  if (status === 429) return "rate_limited";
  if (status === 408 || status >= 500) return "unavailable";
  return "bad_request";
}
