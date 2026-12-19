import { lookup } from "node:dns";
import ipaddr from "ipaddr.js";
import { Agent, fetch } from "undici";
import { SourceError } from "./errors.ts";

export interface SafeFetchSettings {
  userAgent: string;
  timeoutMs: number;
  maxBytes: number;
  /** Sites that may never be read, including their subdomains. */
  blockedHosts: string[];
  /** Tests only: lets requests reach this computer. */
  allowPrivateNetwork?: boolean;
}

export interface SafeResponse {
  status: number;
  url: string;
  headers: { get(name: string): string | null };
  text: string;
  /** The body as it came, for pictures. */
  bytes: Uint8Array;
}

export type SafeFetch = (
  url: string,
  options?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<SafeResponse>;

const MAX_REDIRECTS = 5;

/** True only for normal internet addresses: not this computer, a home or office network, or cloud internals. */
export function isPublicAddress(address: string) {
  if (!ipaddr.isValid(address)) return false;
  return ipaddr.process(address).range() === "unicast";
}

const unwrapHost = (hostname: string) => hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");

/**
 * Reads addresses typed in by users. Each connection is checked at the moment
 * it opens, including after redirects, so a site can't point us at a private
 * network by changing its DNS between the check and the request.
 */
export function createSafeFetch(settings: SafeFetchSettings): SafeFetch {
  const agent = new Agent({
    connect: {
      timeout: settings.timeoutMs,
      // Node allows only 250 ms per address by default, too short for distant servers.
      autoSelectFamilyAttemptTimeout: 3000,
      lookup(hostname, options, callback) {
        lookup(hostname, { ...options, all: true }, (error, addresses) => {
          if (error) return callback(error, "", 0);
          if (
            !settings.allowPrivateNetwork &&
            (addresses.length === 0 || addresses.some(({ address }) => !isPublicAddress(address)))
          ) {
            return callback(new SourceError("not_allowed"), "", 0);
          }
          if (options.all) {
            return (callback as unknown as (e: null, a: typeof addresses) => void)(null, addresses);
          }
          callback(null, addresses[0]!.address, addresses[0]!.family);
        });
      },
    },
  });

  function check(url: URL) {
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new SourceError("bad_address");
    if (url.username || url.password) throw new SourceError("bad_address");
    const host = unwrapHost(url.hostname).toLowerCase();
    if (settings.blockedHosts.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) {
      throw new SourceError("not_allowed");
    }
    if (settings.allowPrivateNetwork) return;
    // An address written as numbers skips the DNS check above, so check it here.
    if (ipaddr.isValid(host) && !isPublicAddress(host)) throw new SourceError("not_allowed");
    if (url.port) throw new SourceError("not_allowed");
  }

  return async (address, { headers = {}, signal } = {}) => {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      throw new SourceError("bad_address");
    }
    const timeout = AbortSignal.timeout(settings.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let sendHeaders: Record<string, string> = { "user-agent": settings.userAgent, ...headers };

    try {
      for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
        check(url);
        const response = await fetch(url, {
          headers: sendHeaders,
          redirect: "manual",
          dispatcher: agent,
          signal: combined,
        });
        const location = response.headers.get("location");
        if (response.status >= 300 && response.status < 400 && location) {
          await response.body?.cancel();
          const next = new URL(location, url);
          if (next.origin !== url.origin) {
            // Never carry a token to a different site.
            const { authorization: _, ...rest } = sendHeaders;
            sendHeaders = rest;
          }
          url = next;
          continue;
        }

        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of response.body ?? []) {
          size += chunk.byteLength;
          if (size > settings.maxBytes) throw new SourceError("too_large");
          chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        return {
          status: response.status,
          url: url.href,
          headers: response.headers,
          text: decode(bytes, response.headers.get("content-type")),
          bytes,
        };
      }
    } catch (error) {
      if (error instanceof SourceError) throw error;
      const cause = (error as Error).cause;
      if (cause instanceof SourceError) throw cause;
      if ((cause as NodeJS.ErrnoException | undefined)?.code === "ENOTFOUND") {
        throw new SourceError("not_found");
      }
      throw new SourceError("unavailable");
    }
    throw new SourceError("unavailable");
  };
}

/** Uses the page's own character set, so older non-English sites stay readable. */
function decode(bytes: Buffer, contentType: string | null) {
  const start = bytes.subarray(0, 1024).toString("latin1");
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1] ??
    /<\?xml[^>]+encoding=["']([\w-]+)/i.exec(start)?.[1] ??
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(start)?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** Turns an unsuccessful status into a reason the user can act on. */
export function checkStatus(status: number) {
  if (status >= 200 && status < 300) return;
  if (status === 404 || status === 410) throw new SourceError("not_found");
  if (status === 401 || status === 402 || status === 403 || status === 451) throw new SourceError("refused");
  if (status === 429) throw new SourceError("rate_limited");
  throw new SourceError("unavailable");
}
