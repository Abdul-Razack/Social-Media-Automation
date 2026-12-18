import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createBuffer, createGoogle, createLinkedin, createMeta, PlatformError, toCommentary, type Gateway, type PlatformId,
  type PublishJob,
} from "../src/index.ts";
import { toTitle } from "../src/google.ts";

type Answer = { status?: number; body?: unknown; headers?: Record<string, string> } | "lost";
interface Sent { url: string; method: string; headers: Headers; body: unknown }

/** A pretend platform. Each rule answers requests whose address or body contains its text. */
let sent: Sent[] = [];
let rules: [string, Answer[]][] = [];
const on = (match: string, ...answers: Answer[]) => void rules.unshift([match, answers]);
const requests = (match: string) => sent.filter(({ url, body }) => `${url} ${String(body)}`.includes(match));

beforeEach(() => {
  sent = [];
  rules = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    sent.push({ url, method: init.method ?? "GET", headers: new Headers(init.headers), body: init.body });
    const rule = rules.find(([match, answers]) => answers.length > 0 && `${url} ${String(init.body)}`.includes(match));
    if (!rule) throw new Error(`Nothing answers ${url}`);
    // The last answer stays, so it can be asked for again.
    const answer = rule[1].length > 1 ? rule[1].shift()! : rule[1][0]!;
    if (answer === "lost") throw new TypeError("connection lost");
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
      status: answer.status ?? 200, headers: answer.headers,
    });
  });
});
afterEach(() => vi.unstubAllGlobals());

const bytes = new Uint8Array([1, 2, 3, 4]);
function jobFor(platform: PlatformId, changes: Partial<PublishJob> = {}): PublishJob {
  const job: PublishJob = {
    platform, accountId: "acc1", details: { organizationId: "org1" }, token: "secret-token",
    text: "Plan first.\n\nThen build.", title: "Plan first.",
    media: { format: platform === "youtube" ? "video" : "image", bytes, alt: "Plan first", publicUrl: "https://app.test/card.jpg" },
    privacy: "public", progress: {}, startedAt: new Date("2026-12-17T09:00:00Z"),
    save: async (progress) => void (job.progress = progress),
    ...changes,
  };
  return job;
}
const failure = (gateway: Gateway, job: PublishJob) =>
  gateway.publish(job).then(() => { throw new Error("It should have failed"); }, (error: PlatformError) => error);

const app = { clientId: "client", clientSecret: "app-secret" };
const video = (job: PublishJob) => ({ ...job.media, format: "video" as const });

describe("Buffer", () => {
  const buffer = createBuffer();
  const created = { body: { data: { createPost: { __typename: "PostActionSuccess", post: { id: "p1" } } } } };
  const status = (post: object) => ({ body: { data: { post } } });

  it("uploads the card, posts straight away, then waits for LinkedIn", async () => {
    on("uploads.buffer.com", { status: 201, body: { id: "asset1" } });
    on("mutation Publish", created);
    on("query Status", status({ status: "sending" }), status({ status: "sent", externalLink: "https://linkedin.com/p" }));
    const job = jobFor("linkedin");
    expect(await buffer.publish(job)).toMatchObject({ done: false });
    expect(job.progress).toEqual({ postId: "p1" });
    expect(await buffer.publish(job)).toEqual({ done: true, id: "p1", url: "https://linkedin.com/p" });
    expect(requests("mutation Publish")).toHaveLength(1);
    const { variables } = JSON.parse(requests("mutation Publish")[0]!.body as string);
    expect(variables.input).toMatchObject({
      channelId: "acc1", text: job.text, mode: "shareNow", schedulingType: "automatic", assets: [{ image: { id: "asset1" } }],
    });
    const metadata = requests("uploads.buffer.com")[0]!.headers.get("upload-metadata")!;
    expect(metadata).toContain(Buffer.from("org1").toString("base64"));
  });

  it("looks for the post after a lost answer, instead of posting again", async () => {
    on("uploads.buffer.com", { status: 201, body: { id: "asset1" } });
    on("mutation Publish", "lost");
    const job = jobFor("linkedin");
    expect(await failure(buffer, job)).toMatchObject({ kind: "unavailable" });
    expect(job.progress).toEqual({ assetId: "asset1", sending: true });

    on("query Recent", { body: { data: { posts: { edges: [{ node: { id: "other", text: "Something else" } }, { node: { id: "p9", text: "Plan first.\nThen build." } }] } } } });
    on("query Status", status({ status: "sent" }));
    expect(await buffer.publish(job)).toEqual({ done: true, id: "p9", url: null });
    expect(requests("mutation Publish")).toHaveLength(1);
  });

  it("posts again only when the lost post can't be found", async () => {
    on("query Recent", { body: { data: { posts: { edges: [] } } } });
    on("mutation Publish", created);
    on("query Status", status({ status: "sent" }));
    expect(await buffer.publish(jobFor("linkedin", { progress: { assetId: "a", sending: true } }))).toMatchObject({ done: true, id: "p1" });
  });

  it("never posts while it can't check", async () => {
    on("query Recent", { status: 503 });
    await failure(buffer, jobFor("linkedin", { progress: { assetId: "a", sending: true } }));
    expect(requests("mutation Publish")).toHaveLength(0);
  });

  it("passes on Buffer's reason, and starts fresh next time", async () => {
    on("mutation Publish", { body: { data: { createPost: { __typename: "InvalidInputError", message: "LinkedIn posts cannot exceed 3000 characters." } } } });
    const job = jobFor("linkedin", { progress: { assetId: "a" } });
    const error = await failure(buffer, job);
    expect(error).toMatchObject({ kind: "rejected", isTemporary: false });
    expect(error.message).toContain("3000 characters");
    expect(job.progress.sending).toBe(false);

    on("query Status", status({ status: "error", error: { message: "Reconnect LinkedIn." } }));
    const second = jobFor("linkedin", { progress: { postId: "p1" } });
    expect((await failure(buffer, second)).message).toContain("Reconnect LinkedIn.");
    expect(second.progress).toEqual({});
  });

  it("reads errors that arrive with status 200", async () => {
    for (const [code, kind] of [["UNAUTHORIZED", "reconnect"], ["FORBIDDEN", "no_access"], ["RATE_LIMIT_EXCEEDED", "limit"], ["UNEXPECTED", "unavailable"]]) {
      on("query Me", { body: { data: null, errors: [{ message: "secret-token", extensions: { code } }] } });
      const error = await buffer.identify("secret-token").catch((e: PlatformError) => e);
      expect(error).toMatchObject({ kind });
      expect(String((error as Error).stack)).not.toContain("secret-token");
    }
  });

  it("offers only working LinkedIn channels", async () => {
    on("query Me", { body: { data: { account: { id: "u1", name: "Asha", organizations: [{ id: "org1" }] } } } });
    on("query Channels", { body: { data: { channels: [
      { id: "c1", displayName: "Asha K", service: "linkedin" },
      { id: "c2", name: "asha", service: "twitter" },
      { id: "c3", name: "old", service: "linkedin", isDisconnected: true },
    ] } } });
    expect(await buffer.identify("t")).toEqual({
      id: "u1", name: "Asha",
      accounts: [{ platform: "linkedin", externalId: "c1", name: "Asha K", details: { organizationId: "org1" } }],
    });
  });

  it("uses sign-in instead of pasted keys once an app is set up", async () => {
    expect(buffer.acceptsKey).toBe(true);
    const withApp = createBuffer(app);
    expect(withApp.acceptsKey).toBe(false);
    const url = new URL(withApp.signIn!.url({ state: "s", challenge: "c", redirectUri: "https://app.test/back" }));
    expect(url.searchParams.get("scope")).toContain("offline_access");
    expect(url.searchParams.get("code_challenge")).toBe("c");
    expect(url.href).not.toContain("app-secret");
    on("auth.buffer.com/token", { status: 400, body: { error: "invalid_grant" } });
    await expect(withApp.refresh!("old")).rejects.toMatchObject({ kind: "reconnect" });
  });
});

describe("LinkedIn", () => {
  const linkedin = createLinkedin({ version: "202609", app });
  const imageReady = () => {
    on("images?action=initializeUpload", { body: { value: { image: "urn:li:image:1", uploadUrl: "https://www.linkedin.com/dms-uploads/img" } } });
    on("dms-uploads/img", { status: 201 });
  };
  const posted = { status: 201, headers: { "x-restli-id": "urn:li:share:9" } };
  const json = (request: Sent) => JSON.parse(String(request.body));

  it("uploads the card and posts to the member's own profile", async () => {
    imageReady();
    on("/rest/posts", posted);
    expect(await linkedin.publish(jobFor("linkedin"))).toEqual({
      done: true, id: "urn:li:share:9", url: "https://www.linkedin.com/feed/update/urn:li:share:9/",
    });
    const [post] = requests("/rest/posts");
    expect(post!.headers.get("linkedin-version")).toBe("202609");
    expect(post!.headers.get("authorization")).toBe("Bearer secret-token");
    expect(json(post!)).toMatchObject({
      author: "urn:li:person:acc1", commentary: "Plan first.\n\nThen build.", visibility: "PUBLIC", lifecycleState: "PUBLISHED",
      content: { media: { id: "urn:li:image:1", altText: "Plan first" } },
    });
    expect(requests("dms-uploads/img")[0]!.body).toBe(bytes);
  });

  it("turns hashtags into real ones, and shows other special characters as they are", () => {
    expect(toCommentary("Plan (first) in C#, @team. #Azure #Cloud_Move")).toBe(
      "Plan \\(first\\) in C\\#, \\@team. {hashtag|\\#|Azure} {hashtag|\\#|Cloud\\_Move}",
    );
  });

  it("never sends the file or token anywhere but LinkedIn", async () => {
    on("images?action=initializeUpload", { body: { value: { image: "urn:li:image:1", uploadUrl: "https://evil.test/upload" } } });
    expect(await failure(linkedin, jobFor("linkedin"))).toMatchObject({ kind: "unavailable" });
    expect(requests("evil.test")).toHaveLength(0);
  });

  it("asks a person to look after an unclear answer, and sends again only when they try again", async () => {
    imageReady();
    on("/rest/posts", "lost");
    const job = jobFor("linkedin");
    expect(await failure(linkedin, job)).toMatchObject({ kind: "unavailable", maybeSent: true });
    expect(job.progress).toMatchObject({ media: "urn:li:image:1", sending: true });
    expect(await failure(linkedin, job)).toMatchObject({ kind: "unconfirmed" });
    expect(requests("/rest/posts")).toHaveLength(1);

    on("/rest/posts", posted);
    job.progress = { ...job.progress, retriedByUser: true };
    expect(await linkedin.publish(job)).toMatchObject({ done: true, id: "urn:li:share:9" });
    expect(requests("/rest/posts")).toHaveLength(2);
    // The card was uploaded once.
    expect(requests("initializeUpload")).toHaveLength(1);
  });

  it("uploads a video in parts, waits for LinkedIn to process it, then posts it", async () => {
    const parts = [
      { uploadUrl: "https://www.linkedin.com/dms-uploads/v1", firstByte: 0, lastByte: 1 },
      { uploadUrl: "https://www.linkedin.com/dms-uploads/v2", firstByte: 2, lastByte: 3 },
    ];
    on("videos?action=initializeUpload", { body: { value: { video: "urn:li:video:1", uploadInstructions: parts, uploadToken: "" } } });
    on("dms-uploads/v1", { headers: { etag: "e1" } });
    on("dms-uploads/v2", { headers: { etag: "e2" } });
    on("finalizeUpload", {});
    on("/rest/videos/urn%3Ali%3Avideo%3A1", { body: { status: "PROCESSING" } }, { body: { status: "AVAILABLE" } });
    on("/rest/posts", posted);
    const job = jobFor("linkedin", { media: video(jobFor("linkedin")) });
    expect(await linkedin.publish(job)).toEqual({ done: false, waitMs: 15_000 });
    expect(await linkedin.publish(job)).toMatchObject({ done: true });
    expect([...(requests("dms-uploads/v1")[0]!.body as Uint8Array)]).toEqual([1, 2]);
    expect([...(requests("dms-uploads/v2")[0]!.body as Uint8Array)]).toEqual([3, 4]);
    expect(json(requests("finalizeUpload")[0]!).finalizeUploadRequest.uploadedPartIds).toEqual(["e1", "e2"]);
    expect(json(requests("/rest/posts")[0]!).content.media).toEqual({ id: "urn:li:video:1" });
    expect(requests("initializeUpload")).toHaveLength(1);
  });

  it("says which setting to change when LinkedIn retires the API version", async () => {
    imageReady();
    on("/rest/posts", { status: 426, body: { code: "VERSION_MISSING" } });
    expect((await failure(linkedin, jobFor("linkedin"))).message).toContain("LINKEDIN_API_VERSION");
  });

  it("signs in without a refresh token, and needs permission to post", async () => {
    expect(createLinkedin({ version: "202609" }).signIn).toBeUndefined();
    const url = new URL(linkedin.signIn!.url({ state: "s", challenge: "c", redirectUri: "https://app.test/back" }));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("scope")).toBe("openid profile w_member_social");
    expect(url.href).not.toContain("app-secret");
    on("oauth/v2/accessToken", { body: { access_token: "t", expires_in: 5_184_000, scope: "openid,profile", refresh_token: "r" } });
    await expect(linkedin.signIn!.exchange({ code: "c", verifier: "v", redirectUri: "https://app.test/back" })).rejects.toMatchObject({
      kind: "no_access",
    });
    on("oauth/v2/accessToken", { body: { access_token: "t", expires_in: 5_184_000, scope: "openid,profile,w_member_social", refresh_token: "r" } });
    const tokens = await linkedin.signIn!.exchange({ code: "c", verifier: "v", redirectUri: "https://app.test/back" });
    expect(tokens.accessToken).toBe("t");
    expect(tokens.refreshToken).toBeUndefined();
    expect(tokens.expiresAt!.getTime() - Date.now()).toBeGreaterThan(59 * 86_400_000);
    expect(String(requests("oauth/v2/accessToken")[0]!.body)).toContain("client_secret=app-secret");
  });

  it("finds the member's own profile", async () => {
    on("/v2/userinfo", { body: { sub: "abc", given_name: "Asha", family_name: "Rao" } });
    expect(await linkedin.identify("t")).toEqual({
      id: "abc", name: "Asha Rao", accounts: [{ platform: "linkedin", externalId: "abc", name: "Asha Rao" }],
    });
  });
});

describe("Instagram", () => {
  const meta = createMeta({ version: "v27.0", app });

  it("prepares the image, waits, then publishes it", async () => {
    on("/acc1/media ", { body: { id: "box1" } });
    on("box1?fields", { body: { status_code: "IN_PROGRESS" } }, { body: { status_code: "FINISHED" } });
    on("media_publish", { body: { id: "ig1" } });
    on("ig1?fields", { body: { permalink: "https://instagram.com/p/1" } });
    const job = jobFor("instagram");
    expect(await meta.publish(job)).toEqual({ done: false, waitMs: 60_000 });
    expect(await meta.publish(job)).toEqual({ done: true, id: "ig1", url: "https://instagram.com/p/1" });
    expect(JSON.parse(requests("/acc1/media ")[0]!.body as string)).toMatchObject({ image_url: "https://app.test/card.jpg", caption: job.text });
    expect(sent.every(({ url }) => !url.includes("secret-token"))).toBe(true);
  });

  it("sees that a post already went out", async () => {
    on("box1?fields", { body: { status_code: "PUBLISHED" } });
    on("/acc1/media?", { body: { data: [{ id: "ig7", caption: "Plan first.\n\nThen build.", permalink: "https://instagram.com/p/7" }] } });
    expect(await meta.publish(jobFor("instagram", { progress: { container: "box1" } }))).toEqual({
      done: true, id: "ig7", url: "https://instagram.com/p/7",
    });
    expect(requests("media_publish")).toHaveLength(0);
  });

  it("sends a video from here, so no public address is needed", async () => {
    on("/acc1/media ", { body: { id: "box2" } });
    on("rupload.facebook.com", { body: { success: true } });
    on("box2?fields", { body: { status_code: "IN_PROGRESS" } });
    const job = jobFor("instagram");
    job.media = { ...video(job), publicUrl: null };
    await meta.publish(job);
    expect(requests("rupload.facebook.com")[0]!.headers.get("file_size")).toBe("4");
    expect(job.progress).toEqual({ container: "box2" });
  });

  it("explains what it can't do", async () => {
    const noAddress = jobFor("instagram");
    noAddress.media.publicUrl = null;
    expect(await failure(meta, noAddress)).toMatchObject({ kind: "needs_public_address" });
    expect((await failure(meta, jobFor("instagram", { text: "x".repeat(2201) }))).message).toContain("2201");
    expect(sent).toHaveLength(0);
  });

  it("makes a new container when the old one expired", async () => {
    on("box1?fields", { body: { status_code: "EXPIRED" } });
    const job = jobFor("instagram", { progress: { container: "box1" } });
    expect(await meta.publish(job)).toEqual({ done: false, waitMs: 0 });
    expect(job.progress).toEqual({});
  });
});

describe("Facebook", () => {
  const meta = createMeta({ version: "v27.0", app });

  it("posts a photo with the approved text", async () => {
    on("/acc1/photos", { body: { id: "photo1", post_id: "acc1_5" } });
    expect(await meta.publish(jobFor("facebook"))).toEqual({ done: true, id: "acc1_5", url: "https://www.facebook.com/acc1_5" });
    const form = sent[0]!.body as FormData;
    expect(form.get("caption")).toBe("Plan first.\n\nThen build.");
    expect((form.get("source") as File).size).toBe(4);
  });

  it("looks for the post after a lost answer", async () => {
    on("/acc1/photos", "lost");
    const job = jobFor("facebook");
    await failure(meta, job);
    on("/acc1/feed", { body: { data: [{ id: "acc1_8", message: "Plan first.\n\nThen build." }] } });
    expect(await meta.publish(job)).toMatchObject({ done: true, id: "acc1_8" });
    expect(requests("/acc1/photos")).toHaveLength(1);
  });

  it("posts videos to their own address", async () => {
    on("graph-video.facebook.com", { body: { id: "v1" } });
    const job = jobFor("facebook");
    job.media = video(job);
    expect(await meta.publish(job)).toMatchObject({ id: "v1" });
  });

  it("understands Meta's error codes", async () => {
    for (const [status, code, kind] of [[401, 190, "reconnect"], [403, 200, "no_access"], [400, 10, "no_access"], [400, 32, "limit"], [500, 2, "unavailable"], [400, 100, "rejected"]] as const) {
      on("/acc1/photos", { status, body: { error: { code, message: "secret-token leaked", error_user_msg: "Try a smaller photo." } } });
      const error = await failure(meta, jobFor("facebook"));
      expect(error.kind).toBe(kind);
      expect(error.message).not.toContain("secret-token");
    }
  });

  it("lists Pages and the Instagram accounts linked to them, page by page", async () => {
    on("me?fields", { body: { id: "me1", name: "Asha" } });
    on("me/accounts",
      { body: { data: [{ id: "1", name: "Shop", access_token: "t1", tasks: ["MANAGE"], instagram_business_account: { id: "9", username: "shop" } }], paging: { next: "https://x", cursors: { after: "more" } } } },
      { body: { data: [{ id: "2", name: "Read only", access_token: "t2", tasks: ["ANALYZE"] }, { id: "3", name: "Blog", access_token: "t3", tasks: ["CREATE_CONTENT"] }] } });
    const { accounts } = await meta.identify("user-token");
    expect(accounts.map(({ platform, name, token }) => [platform, name, token])).toEqual([
      ["facebook", "Shop", "t1"], ["instagram", "@shop", "t1"], ["facebook", "Blog", "t3"],
    ]);
    expect(requests("after=more")).toHaveLength(1);
  });

  it("trades the first token for a long one", async () => {
    on("code=abc", { body: { access_token: "short", expires_in: 3600 } });
    on("fb_exchange_token=short", { body: { access_token: "long", expires_in: 5_184_000 } });
    const tokens = await meta.signIn!.exchange({ code: "abc", verifier: "", redirectUri: "https://app.test/back" });
    expect(tokens.accessToken).toBe("long");
    const address = createMeta({ version: "v27.0", app, configId: "cfg" }).signIn!.url({ state: "s", challenge: "c", redirectUri: "r" });
    expect(address).toContain("config_id=cfg");
    expect(address).not.toContain("scope=");
  });
});

describe("YouTube", () => {
  const google = createGoogle(app);
  const session = "https://www.googleapis.com/upload/session1";

  it("opens an upload, then sends the video", async () => {
    on("uploadType=resumable", { headers: { location: session } });
    on("session1", { body: { id: "yt1" } });
    const job = jobFor("youtube", { privacy: "unlisted" });
    expect(await google.publish(job)).toEqual({ done: true, id: "yt1", url: "https://www.youtube.com/watch?v=yt1" });
    expect(JSON.parse(sent[0]!.body as string)).toMatchObject({
      snippet: { title: "Plan first." }, status: { privacyStatus: "unlisted", selfDeclaredMadeForKids: false },
    });
    expect(job.progress).toEqual({ session });
  });

  it("asks how far an interrupted upload came, and never uploads twice", async () => {
    on("session1", { body: { id: "yt1" } });
    expect(await google.publish(jobFor("youtube", { progress: { session } }))).toMatchObject({ done: true, id: "yt1" });
    expect(sent.map(({ headers }) => headers.get("content-range"))).toEqual(["bytes */4"]);
  });

  it("sends only the missing part", async () => {
    on("session1", { status: 308, headers: { range: "bytes=0-1" } }, { body: { id: "yt1" } });
    await google.publish(jobFor("youtube", { progress: { session } }));
    expect(sent[1]!.headers.get("content-range")).toBe("bytes 2-3/4");
    expect(sent[1]!.body).toEqual(new Uint8Array([3, 4]));
  });

  it("never sends the token to a strange address", async () => {
    on("uploadType=resumable", { headers: { location: "https://evil.test/googleapis.com" } });
    await failure(google, jobFor("youtube"));
    expect(requests("evil.test")).toHaveLength(0);
  });

  it("explains limits and missing permissions", async () => {
    on("uploadType=resumable", { status: 403, body: { error: { errors: [{ reason: "quotaExceeded" }] } } });
    expect(await failure(google, jobFor("youtube"))).toMatchObject({ kind: "limit", retryAfterMs: 3_600_000 });
    on("oauth2.googleapis.com", { body: { access_token: "a", scope: "openid" } });
    await expect(google.signIn!.exchange({ code: "c", verifier: "v", redirectUri: "r" })).rejects.toMatchObject({ kind: "no_access" });
  });

  it("makes titles YouTube accepts", () => {
    expect(toTitle("A <b>bold</b>\nstart")).toBe("A bbold/b start");
    const long = toTitle("word ".repeat(40));
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long.endsWith("word…")).toBe(true);
  });
});
