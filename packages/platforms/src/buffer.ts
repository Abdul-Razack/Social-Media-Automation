import { findGateway } from "./catalog.ts";
import { PlatformError } from "./errors.ts";
import { call, classifyGrant, need, toTokens, UPLOAD_TIMEOUT_MS, type Reply } from "./http.ts";
import { sameText, searchFrom, sendOnce } from "./once.ts";
import type { Gateway, PublishJob } from "./types.ts";

const API = "https://api.buffer.com";
const SIGN_IN = "https://auth.buffer.com";
const UPLOADS = "https://uploads.buffer.com/uploads";
const SCOPES = "account:read posts:read posts:write assets:read assets:write offline_access";
const CHECK_AGAIN_MS = 20_000;

const CODES: Record<string, () => PlatformError> = {
  UNAUTHORIZED: () => new PlatformError("reconnect"),
  FORBIDDEN: () => new PlatformError("no_access"),
  NOT_FOUND: () => new PlatformError("rejected", { detail: "It's no longer in Buffer." }),
  RATE_LIMIT_EXCEEDED: () => new PlatformError("limit"),
  UNEXPECTED: () => new PlatformError("unavailable", { maybeSent: true }),
};

/** Buffer answers 200 even when something is wrong, so the body is always checked. */
async function ask(token: string, query: string, variables: object, signal?: AbortSignal): Promise<Reply["body"]> {
  const { body } = await call(API, { token, json: { query, variables }, signal });
  const problem = body?.errors?.[0];
  if (problem) throw CODES[problem.extensions?.code]?.() ?? new PlatformError("rejected");
  if (!body?.data) throw new PlatformError("unavailable", { maybeSent: true });
  return body.data;
}

const encode = (value: string) => Buffer.from(value, "utf8").toString("base64");

async function upload(job: PublishJob) {
  const { bytes, format } = job.media;
  const { body } = await call(UPLOADS, {
    token: job.token,
    headers: {
      "tus-resumable": "1.0.0",
      "content-type": "application/offset+octet-stream",
      "upload-length": String(bytes.byteLength),
      "upload-metadata": `filename ${encode(format === "video" ? "post.mp4" : "post.jpg")},organizationId ${encode(job.details.organizationId ?? "")}`,
    },
    body: bytes,
    timeoutMs: UPLOAD_TIMEOUT_MS,
    signal: job.signal,
  });
  return need(body?.id);
}

async function createPost(job: PublishJob, assetId: string) {
  const asset = job.media.format === "video"
    ? { video: { id: assetId } }
    : { image: { id: assetId, metadata: { altText: job.media.alt } } };
  const { createPost: result } = await ask(
    job.token,
    `mutation Publish($input: CreatePostInput!) {
      createPost(input: $input) {
        __typename
        ... on PostActionSuccess { post { id } }
        ... on MutationError { message }
      }
    }`,
    {
      input: {
        channelId: job.accountId, text: job.text, assets: [asset],
        // Our own clock decides when, so Buffer posts it straight away.
        schedulingType: "automatic", mode: "shareNow", aiAssisted: true,
      },
    },
    job.signal,
  );
  if (result?.post?.id) return need(result.post.id);
  const detail = result?.message;
  switch (result?.__typename) {
    case "LimitReachedError": throw new PlatformError("limit", { detail });
    case "UnauthorizedError": throw new PlatformError("no_access");
    case "InvalidInputError":
    case "NotFoundError": throw new PlatformError("rejected", { detail });
    default: throw new PlatformError("unavailable", { maybeSent: true });
  }
}

async function findPost(job: PublishJob) {
  const { posts } = await ask(
    job.token,
    `query Recent($input: PostsInput!) { posts(first: 50, input: $input) { edges { node { id text } } } }`,
    {
      input: {
        organizationId: job.details.organizationId,
        filter: { channelIds: [job.accountId], createdAt: { start: searchFrom(job).toISOString() } },
      },
    },
    job.signal,
  );
  const match = posts?.edges?.find(({ node }: { node: { text?: string } }) => sameText(node?.text, job.text));
  return match ? need(match.node.id) : null;
}

/** LinkedIn only. Its rules don't let an app like ours post automatically, and Buffer is an approved partner. */
export function createBuffer(app?: { clientId: string; clientSecret: string }): Gateway {
  const tokenCall = async (fields: Record<string, string>) =>
    toTokens(
      (
        await call(`${SIGN_IN}/token`, {
          body: new URLSearchParams({ client_id: app!.clientId, client_secret: app!.clientSecret, ...fields }),
          classify: classifyGrant,
        })
      ).body,
    );

  return {
    id: "buffer",
    // Buffer says keys are only for your own account, so they're off once its app is set up.
    acceptsKey: !app,
    ...(app && {
      signIn: {
        url: ({ state, challenge, redirectUri }) =>
          `${SIGN_IN}/auth?${new URLSearchParams({
            client_id: app.clientId, redirect_uri: redirectUri, response_type: "code", scope: SCOPES, state,
            code_challenge: challenge, code_challenge_method: "S256", prompt: "consent",
          })}`,
        exchange: ({ code, verifier, redirectUri }) =>
          tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }),
      },
      refresh: (refreshToken: string) => tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken }),
    }),

    async identify(token) {
      const { account } = await ask(token, `query Me { account { id name email organizations { id } } }`, {});
      const accounts = [];
      for (const { id: organizationId } of account?.organizations ?? []) {
        const { channels } = await ask(
          token,
          `query Channels($input: ChannelsInput!) { channels(input: $input) { id name displayName service isDisconnected isLocked } }`,
          { input: { organizationId } },
        );
        for (const channel of channels ?? []) {
          if (channel.service !== "linkedin" || channel.isLocked || channel.isDisconnected) continue;
          accounts.push({
            platform: "linkedin" as const,
            externalId: need(channel.id),
            name: channel.displayName || channel.name || "LinkedIn",
            details: { organizationId: need(organizationId) },
          });
        }
      }
      if (accounts.length === 0) {
        throw new PlatformError("no_accounts", { detail: findGateway("buffer")!.needs });
      }
      return { id: need(account?.id), name: account.name || account.email || "Buffer", accounts };
    },

    async publish(job) {
      let { assetId, postId } = job.progress as { assetId?: string; postId?: string };
      if (!postId) {
        if (!assetId) {
          assetId = await upload(job);
          await job.save({ ...job.progress, assetId });
        }
        postId = await sendOnce(job, { find: () => findPost(job), send: () => createPost(job, assetId!) });
        await job.save({ postId });
      }
      const { post } = await ask(
        job.token,
        `query Status($input: PostInput!) { post(input: $input) { status externalLink error { message } } }`,
        { input: { id: postId } },
        job.signal,
      );
      if (post?.status === "sent") return { done: true, id: postId, url: post.externalLink ?? null };
      if (post?.status === "error") {
        // Buffer gave up on this one, so another try has to start fresh.
        await job.save({});
        throw new PlatformError("rejected", { detail: post.error?.message });
      }
      return { done: false, waitMs: CHECK_AGAIN_MS };
    },
  };
}
