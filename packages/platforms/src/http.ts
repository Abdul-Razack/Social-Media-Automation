import { PlatformError } from "./errors.ts";

export interface Reply {
  status: number;
  headers: Headers;
  // Every platform answers in its own shape, and each caller checks what it reads.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

export interface CallOptions {
  method?: "GET" | "POST" | "PUT";
  token?: string;
  headers?: Record<string, string>;
  json?: object;
  body?: URLSearchParams | FormData | Uint8Array<ArrayBuffer>;
  /** Answers outside 200 to 299 that aren't a failure. */
  accept?: number[];
  timeoutMs?: number;
  signal?: AbortSignal;
  /** What a refusal means on this platform. */
  classify?: (reply: Reply) => PlatformError | undefined;
}

const TIMEOUT_MS = 30_000;
export const UPLOAD_TIMEOUT_MS = 180_000;

function retryAfter(headers: Headers) {
  const seconds = Number(headers.get("retry-after"));
  return seconds > 0 ? seconds * 1000 : undefined;
}

function classifyStatus({ status, headers }: Reply) {
  if (status === 401) return new PlatformError("reconnect");
  if (status === 403) return new PlatformError("no_access");
  if (status === 429) return new PlatformError("limit", { retryAfterMs: retryAfter(headers) });
  // The server may have done the work before it failed.
  if (status === 408 || status >= 500) return new PlatformError("unavailable", { maybeSent: true });
  return new PlatformError("rejected");
}

/** Calls a platform and turns every failure into a PlatformError. */
export async function call(url: string, options: CallOptions = {}): Promise<Reply> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
  let reply: Reply;
  try {
    const response = await fetch(url, {
      method: options.method ?? (options.json || options.body ? "POST" : "GET"),
      headers: {
        ...(options.token && { authorization: `Bearer ${options.token}` }),
        ...(options.json && { "content-type": "application/json" }),
        ...options.headers,
      },
      body: options.json ? JSON.stringify(options.json) : options.body,
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      // A redirect could carry a token to another address, so none is followed.
      redirect: "manual",
    });
    const text = await response.text();
    reply = { status: response.status, headers: response.headers, body: parse(text) };
  } catch {
    throw new PlatformError("unavailable", { maybeSent: true });
  }
  if ((reply.status >= 200 && reply.status < 300) || options.accept?.includes(reply.status)) return reply;
  throw options.classify?.(reply) ?? classifyStatus(reply);
}

function parse(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** An answer without the part we need. It may still have worked. */
export function need(value: unknown): string {
  if (typeof value === "string" && value) return value;
  if (typeof value === "number") return String(value);
  throw new PlatformError("unavailable", { maybeSent: true });
}

export function toTokens(body: Reply["body"], now = Date.now()) {
  const seconds = Number(body?.expires_in);
  return {
    accessToken: need(body?.access_token),
    ...(typeof body?.refresh_token === "string" && { refreshToken: body.refresh_token as string }),
    ...(seconds > 0 && { expiresAt: new Date(now + seconds * 1000) }),
  };
}

/** For sign-in and refresh calls, where a refusal means the user has to connect again. */
export const classifyGrant = ({ status, body }: Reply) =>
  status === 400 || status === 401
    ? new PlatformError(body?.error === "invalid_client" ? "unavailable" : "reconnect")
    : undefined;
