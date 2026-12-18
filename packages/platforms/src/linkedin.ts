import { PlatformError } from "./errors.ts";
import { call, classifyGrant, need, toTokens, UPLOAD_TIMEOUT_MS, type Reply } from "./http.ts";
import { sendOnce } from "./once.ts";
import type { Gateway, PublishJob } from "./types.ts";

const API = "https://api.linkedin.com";
const SIGN_IN = "https://www.linkedin.com/oauth/v2";
// "Sign In with LinkedIn using OpenID Connect" gives openid and profile, "Share on LinkedIn" gives w_member_social.
const POST_SCOPE = "w_member_social";
const SCOPES = ["openid", "profile", POST_SCOPE];
const COMMENTARY_MAX = 3000;
const CHECK_AGAIN_MS = 15_000;

/** LinkedIn reads these as formatting, and may cut the post short at one that isn't escaped. */
const RESERVED = /[\\|{}@[\]()<>#*_~]/g;

/**
 * Turns plain text into LinkedIn's "little text format": hashtags become real
 * hashtags, and every other special character is shown as itself.
 */
export function toCommentary(text: string) {
  return text
    .split(/(?<![\p{L}\p{N}_])(#[\p{L}\p{N}_]+)/u)
    .map((part, index) =>
      index % 2 === 1 ? `{hashtag|\\#|${part.slice(1).replace(RESERVED, "\\$&")}}` : part.replace(RESERVED, "\\$&"),
    )
    .join("");
}

const classify = ({ status, body }: Reply) => {
  const detail = typeof body?.message === "string" ? body.message : undefined;
  if (status === 426 || body?.code === "NONEXISTENT_VERSION" || body?.code === "VERSION_MISSING") {
    return new PlatformError("unavailable", {
      detail: "LinkedIn doesn't accept the API version this server asks for. Set LINKEDIN_API_VERSION in .env to a recent month, like 202612.",
    });
  }
  if (status === 401) return new PlatformError("reconnect");
  if (status === 403) return new PlatformError("no_access");
  if (status === 422 || status === 400) return new PlatformError("rejected", { detail });
  return undefined;
};

/** Uploads go to an address LinkedIn gives us. Our token is only ever sent to LinkedIn itself. */
function checkUploadUrl(value: unknown) {
  const url = need(value);
  const { protocol, hostname } = new URL(url);
  if (protocol !== "https:" || !(hostname === "linkedin.com" || hostname.endsWith(".linkedin.com"))) {
    throw new PlatformError("unavailable");
  }
  return url;
}

/** Posts to the member's own profile, with LinkedIn's own API. */
export function createLinkedin(options: { version: string; app?: { clientId: string; clientSecret: string } }): Gateway {
  const { app } = options;
  const rest = (path: string, token: string, init: { json?: object; method?: "GET" | "POST"; signal?: AbortSignal } = {}) =>
    call(`${API}/rest${path}`, {
      ...init,
      token,
      headers: { "linkedin-version": options.version, "x-restli-protocol-version": "2.0.0" },
      classify,
    });

  const author = (job: PublishJob) => `urn:li:person:${job.accountId}`;

  async function uploadImage(job: PublishJob) {
    const { body } = await rest("/images?action=initializeUpload", job.token, {
      json: { initializeUploadRequest: { owner: author(job) } }, signal: job.signal,
    });
    const image = need(body?.value?.image);
    await call(checkUploadUrl(body?.value?.uploadUrl), {
      method: "PUT", token: job.token, body: job.media.bytes, timeoutMs: UPLOAD_TIMEOUT_MS, signal: job.signal, classify,
    });
    return image;
  }

  async function uploadVideo(job: PublishJob) {
    const { bytes } = job.media;
    const { body } = await rest("/videos?action=initializeUpload", job.token, {
      json: {
        initializeUploadRequest: { owner: author(job), fileSizeBytes: bytes.byteLength, uploadCaptions: false, uploadThumbnail: false },
      },
      signal: job.signal,
    });
    const video = need(body?.value?.video);
    const parts: { uploadUrl: string; firstByte: number; lastByte: number }[] = body?.value?.uploadInstructions ?? [];
    if (parts.length === 0) throw new PlatformError("unavailable");
    // Each part answers with a tag, and LinkedIn needs them all, in order, to put the video together.
    const tags: string[] = [];
    for (const part of parts) {
      const reply = await call(checkUploadUrl(part.uploadUrl), {
        method: "PUT", body: bytes.slice(part.firstByte, part.lastByte + 1),
        headers: { "content-type": "application/octet-stream" },
        timeoutMs: UPLOAD_TIMEOUT_MS, signal: job.signal, classify,
      });
      tags.push(need(reply.headers.get("etag")));
    }
    await rest("/videos?action=finalizeUpload", job.token, {
      json: { finalizeUploadRequest: { video, uploadToken: body?.value?.uploadToken ?? "", uploadedPartIds: tags } },
      signal: job.signal,
    });
    return video;
  }

  async function createPost(job: PublishJob, media: string) {
    const commentary = toCommentary(job.text);
    if (commentary.length > COMMENTARY_MAX) {
      throw new PlatformError("rejected", { detail: "The text is too long for LinkedIn, which allows 3,000 characters." });
    }
    const { headers, body } = await rest("/posts", job.token, {
      json: {
        author: author(job),
        commentary,
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        content: { media: { id: media, ...(job.media.format === "image" && { altText: job.media.alt.slice(0, 4000) }) } },
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      },
      signal: job.signal,
    });
    return need(headers.get("x-restli-id") ?? body?.id);
  }

  return {
    id: "linkedin",
    acceptsKey: false,
    ...(app && {
      signIn: {
        // LinkedIn web apps prove themselves with the client secret, so the PKCE challenge isn't sent.
        url: ({ state, redirectUri }) =>
          `${SIGN_IN}/authorization?${new URLSearchParams({
            response_type: "code", client_id: app.clientId, redirect_uri: redirectUri, state, scope: SCOPES.join(" "),
          })}`,
        async exchange({ code, redirectUri }) {
          const { body } = await call(`${SIGN_IN}/accessToken`, {
            body: new URLSearchParams({
              grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: app.clientId, client_secret: app.clientSecret,
            }),
            classify: classifyGrant,
          });
          const granted = String(body?.scope ?? "").split(/[\s,]+/);
          if (!granted.includes(POST_SCOPE)) throw new PlatformError("no_access");
          // LinkedIn gives apps like this no refresh token: the user signs in again when it runs out.
          const { refreshToken: _, ...tokens } = toTokens(body);
          return tokens;
        },
      },
    }),

    async identify(token) {
      const { body } = await call(`${API}/v2/userinfo`, { token, classify });
      const id = need(body?.sub);
      const name =
        (typeof body?.name === "string" && body.name) ||
        [body?.given_name, body?.family_name].filter((part) => typeof part === "string").join(" ") ||
        "LinkedIn";
      return { id, name, accounts: [{ platform: "linkedin", externalId: id, name }] };
    },

    async publish(job) {
      let { media, postId } = job.progress as { media?: string; postId?: string };
      if (postId) return { done: true, id: postId, url: `https://www.linkedin.com/feed/update/${postId}/` };

      if (!media) {
        media = job.media.format === "video" ? await uploadVideo(job) : await uploadImage(job);
        await job.save({ ...job.progress, media });
      }

      if (job.media.format === "video") {
        const { body } = await rest(`/videos/${encodeURIComponent(media)}`, job.token, { signal: job.signal });
        if (body?.status === "PROCESSING_FAILED") {
          // That upload can't be used, so the next try starts again.
          await job.save({});
          throw new PlatformError("rejected", { detail: "LinkedIn couldn't process the video." });
        }
        if (body?.status !== "AVAILABLE") return { done: false, waitMs: CHECK_AGAIN_MS };
      }

      // Looking through a member's posts needs a permission LinkedIn keeps for its partners. So after an unclear
      // answer, a person has to look. Trying again from the Posts page means they did, and it wasn't there.
      // That counts once: if this try is unclear too, they're asked again.
      const checkedByUser = job.progress.retriedByUser === true;
      if (checkedByUser) {
        const { retriedByUser: _, ...rest } = job.progress;
        await job.save(rest);
      }
      postId = await sendOnce(job, {
        find: async () => {
          if (!checkedByUser) throw new PlatformError("unconfirmed");
          return null;
        },
        send: () => createPost(job, media!),
      });
      await job.save({ postId });
      return { done: true, id: postId, url: `https://www.linkedin.com/feed/update/${postId}/` };
    },
  };
}
