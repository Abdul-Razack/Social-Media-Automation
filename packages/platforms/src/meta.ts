import { findGateway } from "./catalog.ts";
import { PlatformError } from "./errors.ts";
import { call, need, toTokens, UPLOAD_TIMEOUT_MS, type CallOptions, type Reply } from "./http.ts";
import { sameText, searchFrom, sendOnce } from "./once.ts";
import type { FoundAccount, Gateway, PublishJob, PublishResult } from "./types.ts";

const SCOPES = [
  "pages_show_list", "pages_read_engagement", "pages_manage_posts", "instagram_basic", "instagram_content_publish",
];
const CAPTION_MAX = 2200;
/** Meta asks for at most one check a minute. */
const CHECK_AGAIN_MS = 60_000;
const MAX_PAGES = 10;
const CAN_POST = ["CREATE_CONTENT", "MANAGE", "PROFILE_PLUS_CREATE_CONTENT", "PROFILE_PLUS_FULL_CONTROL"];
const LIMIT_CODES = [4, 17, 32, 341, 613];

function classify({ status, body }: Reply) {
  const error = body?.error;
  if (!error) return undefined;
  const code = Number(error.code);
  const detail = error.error_user_msg;
  if (code === 190 || code === 102) return new PlatformError("reconnect");
  if (code === 10 || code === 3 || (code >= 200 && code < 300)) return new PlatformError("no_access");
  if (LIMIT_CODES.includes(code) || (code >= 80_000 && code < 80_100) || error.error_subcode === 2207042) {
    return new PlatformError("limit", { detail });
  }
  if (code === 1 || code === 2 || error.is_transient || status >= 500) {
    return new PlatformError("unavailable", { maybeSent: true });
  }
  return new PlatformError("rejected", { detail });
}

export function createMeta({ version, app, configId }: {
  version: string;
  app?: { clientId: string; clientSecret: string };
  /** From Facebook Login for Business. It replaces the list of permissions. */
  configId?: string;
}): Gateway {
  const graph = `https://graph.facebook.com/${version}`;
  const ask = async (path: string, options: CallOptions = {}) =>
    (await call(`${graph}/${path}`, { classify, ...options })).body;

  // --- Instagram. A post is prepared in a "container" first, and publishing one twice is impossible. ---

  async function prepareInstagram(job: PublishJob) {
    if (job.text.length > CAPTION_MAX) {
      throw new PlatformError("rejected", {
        detail: `Instagram allows ${CAPTION_MAX} characters, and this post has ${job.text.length}.`,
      });
    }
    const { token, signal, media } = job;
    const create = (fields: object) =>
      ask(`${job.accountId}/media`, { token, signal, json: { caption: job.text, ...fields } });
    if (media.format === "image") {
      if (!media.publicUrl) throw new PlatformError("needs_public_address");
      const { id } = (await create({ image_url: media.publicUrl, alt_text: media.alt })) ?? {};
      await job.save({ container: need(id) });
      return;
    }
    const { id } = (await create({ media_type: "REELS", upload_type: "resumable", share_to_feed: true })) ?? {};
    const container = need(id);
    await call(`https://rupload.facebook.com/ig-api-upload/${version}/${container}`, {
      headers: { authorization: `OAuth ${token}`, offset: "0", file_size: String(media.bytes.byteLength) },
      body: media.bytes, timeoutMs: UPLOAD_TIMEOUT_MS, signal, classify,
    });
    await job.save({ container });
  }

  async function findOnInstagram(job: PublishJob) {
    const found = await ask(
      `${job.accountId}/media?${new URLSearchParams({ fields: "id,caption,permalink", since: String(Math.floor(searchFrom(job).getTime() / 1000)), limit: "25" })}`,
      { token: job.token, signal: job.signal },
    );
    return found?.data?.find(({ caption }: { caption?: string }) => sameText(caption, job.text)) ?? null;
  }

  async function publishInstagram(job: PublishJob): Promise<PublishResult> {
    const { token, signal } = job;
    if (!job.progress.container) await prepareInstagram(job);
    const container = String(job.progress.container);
    const { status_code: status } = (await ask(`${container}?fields=status_code`, { token, signal })) ?? {};
    if (status === "PUBLISHED") {
      const post = await findOnInstagram(job).catch(() => null);
      return { done: true, id: post?.id ?? container, url: post?.permalink ?? null };
    }
    if (status === "ERROR" || status === "EXPIRED") {
      await job.save({});
      if (status === "EXPIRED") return { done: false, waitMs: 0 };
      throw new PlatformError("rejected", { detail: "Instagram couldn't process the file." });
    }
    if (status !== "FINISHED") return { done: false, waitMs: CHECK_AGAIN_MS };
    const id = need((await ask(`${job.accountId}/media_publish`, { token, signal, json: { creation_id: container } }))?.id);
    // It's live now, so a missing link must not count as a failure.
    const details = await ask(`${id}?fields=permalink`, { token, signal }).catch(() => null);
    return { done: true, id, url: details?.permalink ?? null };
  }

  // --- Facebook Pages ---

  async function findOnPage(job: PublishJob) {
    const isVideo = job.media.format === "video";
    const field = isVideo ? "description" : "message";
    const query = new URLSearchParams({
      fields: `id,${field}`, since: String(Math.floor(searchFrom(job).getTime() / 1000)), limit: "50",
    });
    const found = await ask(`${job.accountId}/${isVideo ? "videos" : "feed"}?${query}`, { token: job.token, signal: job.signal });
    return found?.data?.find((post: Record<string, string>) => sameText(post[field], job.text))?.id ?? null;
  }

  async function publishFacebook(job: PublishJob): Promise<PublishResult> {
    const { media, token, signal } = job;
    const id = await sendOnce(job, {
      find: () => findOnPage(job),
      async send() {
        const body = new FormData();
        const options = { token, signal, body, timeoutMs: UPLOAD_TIMEOUT_MS, classify };
        if (media.format === "video") {
          body.set("title", job.title);
          body.set("description", job.text);
          body.set("source", new Blob([media.bytes], { type: "video/mp4" }), "post.mp4");
          const reply = await call(`https://graph-video.facebook.com/${version}/${job.accountId}/videos`, options);
          return need(reply.body?.id);
        }
        body.set("caption", job.text);
        body.set("alt_text_custom", media.alt);
        body.set("source", new Blob([media.bytes], { type: "image/jpeg" }), "post.jpg");
        const reply = await call(`${graph}/${job.accountId}/photos`, options);
        return need(reply.body?.post_id ?? reply.body?.id);
      },
    });
    return { done: true, id, url: `https://www.facebook.com/${id}` };
  }

  return {
    id: "meta",
    acceptsKey: false,
    ...(app && {
      signIn: {
        url: ({ state, redirectUri }) =>
          `https://www.facebook.com/${version}/dialog/oauth?${new URLSearchParams({
            client_id: app.clientId, redirect_uri: redirectUri, state, response_type: "code",
            ...(configId ? { config_id: configId } : { scope: SCOPES.join(",") }),
          })}`,
        async exchange({ code, redirectUri }) {
          const trade = async (fields: Record<string, string>) =>
            toTokens(
              await ask(`oauth/access_token?${new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, ...fields })}`),
            );
          const short = await trade({ redirect_uri: redirectUri, code });
          // Lasts about 60 days instead of an hour. The keys of Pages come from it, and those don't expire.
          return trade({ grant_type: "fb_exchange_token", fb_exchange_token: short.accessToken });
        },
      },
    }),

    async identify(token) {
      const me = await ask("me?fields=id,name", { token });
      const accounts: FoundAccount[] = [];
      let after: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const query = new URLSearchParams({
          fields: "id,name,access_token,tasks,instagram_business_account{id,username}", limit: "100", ...(after && { after }),
        });
        const found = await ask(`me/accounts?${query}`, { token });
        for (const { id, name, access_token: pageToken, tasks, instagram_business_account: instagram } of found?.data ?? []) {
          if (!pageToken || (tasks && !tasks.some((task: string) => CAN_POST.includes(task)))) continue;
          accounts.push({ platform: "facebook", externalId: need(id), name: name ?? "Facebook Page", token: pageToken });
          if (instagram?.id) {
            accounts.push({
              platform: "instagram", externalId: need(instagram.id),
              name: instagram.username ? `@${instagram.username}` : (name ?? "Instagram"), token: pageToken,
            });
          }
        }
        after = found?.paging?.next ? found.paging.cursors?.after : undefined;
        if (!after) break;
      }
      if (accounts.length === 0) {
        throw new PlatformError("no_accounts", { detail: findGateway("meta")!.needs });
      }
      return { id: need(me?.id), name: me?.name ?? "Facebook", accounts };
    },

    publish: (job) => (job.platform === "instagram" ? publishInstagram(job) : publishFacebook(job)),
  };
}
