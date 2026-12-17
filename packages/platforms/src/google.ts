import { findGateway } from "./catalog.ts";
import { PlatformError } from "./errors.ts";
import { call, classifyGrant, need, toTokens, UPLOAD_TIMEOUT_MS, type Reply } from "./http.ts";
import type { Gateway, PublishJob } from "./types.ts";

const API = "https://www.googleapis.com";
const TOKENS = "https://oauth2.googleapis.com/token";
const UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload";
const SCOPES = [UPLOAD_SCOPE, "https://www.googleapis.com/auth/youtube.readonly"];
const TITLE_MAX = 100;
const DESCRIPTION_MAX_BYTES = 5000;

const REASONS: Record<string, () => PlatformError> = {
  quotaExceeded: () => new PlatformError("limit", { retryAfterMs: 3_600_000 }),
  rateLimitExceeded: () => new PlatformError("limit"),
  uploadLimitExceeded: () => new PlatformError("limit", { detail: "YouTube limits how many videos a channel can upload in a day.", retryAfterMs: 3_600_000 }),
  youtubeSignupRequired: () => new PlatformError("rejected", { detail: findGateway("google")!.needs }),
  insufficientPermissions: () => new PlatformError("no_access"),
  authError: () => new PlatformError("reconnect"),
};

const classify = ({ body }: Reply) => REASONS[body?.error?.errors?.[0]?.reason ?? ""]?.();

/** YouTube refuses < and >, and long titles. Cuts between words where it can. */
export function toTitle(text: string) {
  const clean = text.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  if (clean.length <= TITLE_MAX) return clean;
  const cut = clean.slice(0, TITLE_MAX - 1);
  const space = cut.lastIndexOf(" ");
  // Never half of an emoji or another double character.
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\ud800-\udbff]$/, "")}…`;
}

export function createGoogle(app?: { clientId: string; clientSecret: string }): Gateway {
  const tokenCall = async (fields: Record<string, string>) =>
    (
      await call(TOKENS, {
        body: new URLSearchParams({ client_id: app!.clientId, client_secret: app!.clientSecret, ...fields }),
        classify: classifyGrant,
      })
    ).body;

  /** Opens an upload. Its address also tells us later whether the upload was finished. */
  async function openUpload(job: PublishJob) {
    const description = job.text.replace(/[<>]/g, "");
    const size = Buffer.byteLength(description, "utf8");
    if (size > DESCRIPTION_MAX_BYTES) {
      throw new PlatformError("rejected", { detail: "The text is too long for a YouTube description." });
    }
    const { headers } = await call(`${API}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
      token: job.token,
      headers: { "x-upload-content-length": String(job.media.bytes.byteLength), "x-upload-content-type": "video/mp4" },
      json: {
        snippet: { title: toTitle(job.title), description },
        status: { privacyStatus: job.privacy, selfDeclaredMadeForKids: false },
      },
      signal: job.signal, classify,
    });
    const session = need(headers.get("location"));
    const { protocol, hostname } = new URL(session);
    if (protocol !== "https:" || !hostname.endsWith(".googleapis.com")) throw new PlatformError("unavailable");
    await job.save({ session });
    return session;
  }

  return {
    id: "google",
    acceptsKey: false,
    ...(app && {
      signIn: {
        url: ({ state, challenge, redirectUri }) =>
          `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
            client_id: app.clientId, redirect_uri: redirectUri, response_type: "code", scope: SCOPES.join(" "), state,
            code_challenge: challenge, code_challenge_method: "S256",
            // Both are needed to keep working when the user isn't here.
            access_type: "offline", prompt: "consent",
          })}`,
        async exchange({ code, verifier, redirectUri }) {
          const body = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier });
          if (!String(body?.scope ?? "").split(" ").includes(UPLOAD_SCOPE)) throw new PlatformError("no_access");
          return toTokens(body);
        },
      },
      refresh: async (refreshToken: string) => toTokens(await tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken })),
    }),

    async identify(token) {
      const { body } = await call(`${API}/youtube/v3/channels?part=snippet&mine=true`, { token, classify });
      const channel = body?.items?.[0];
      if (!channel) throw new PlatformError("no_accounts", { detail: findGateway("google")!.needs });
      const id = need(channel.id);
      const name = channel.snippet?.title ?? "YouTube";
      return { id, name, accounts: [{ platform: "youtube", externalId: id, name }] };
    },

    async publish(job) {
      const { bytes } = job.media;
      const size = bytes.byteLength;
      const send = (session: string, body: Uint8Array<ArrayBuffer>, range: string) =>
        call(session, {
          method: "PUT", token: job.token, headers: { "content-range": range }, body,
          accept: [308], timeoutMs: UPLOAD_TIMEOUT_MS, signal: job.signal, classify,
        });
      const whole = `bytes 0-${size - 1}/${size}`;

      let reply: Reply;
      try {
        if (typeof job.progress.session === "string") {
          // Asks how far the last try came. A finished upload answers with its video.
          reply = await send(job.progress.session, new Uint8Array(), `bytes */${size}`);
          if (reply.status === 308) {
            const last = /-(\d+)$/.exec(reply.headers.get("range") ?? "")?.[1];
            const from = last ? Number(last) + 1 : 0;
            reply = await send(job.progress.session, bytes.slice(from), `bytes ${from}-${size - 1}/${size}`);
          }
        } else {
          reply = await send(await openUpload(job), bytes, whole);
        }
      } catch (error) {
        // A clear refusal ends this upload, so the next try opens a new one.
        if (error instanceof PlatformError && error.kind === "rejected") await job.save({});
        throw error;
      }
      if (reply.status === 308) return { done: false, waitMs: 0 };
      const id = need(reply.body?.id);
      return { done: true, id, url: `https://www.youtube.com/watch?v=${id}` };
    },
  };
}
