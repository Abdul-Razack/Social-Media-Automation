import { randomUUID } from "node:crypto";
import { eq, schema, sql } from "@social/db";
import { PlatformError, type Gateway, type Identity, type PublishJob, type PublishResult, type Tokens } from "@social/platforms";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMediaLinks } from "../src/media-links.ts";
import { fromLocal, upcomingTimes } from "../src/next-time.ts";
import { createAccountStore, type AccountStore } from "../src/platform-accounts.ts";
import { formatsFor, isPublicAddress } from "../src/publish-settings.ts";
import { createPublishQueue, startPublishJobs } from "../src/publish-jobs.ts";
import { createPublisher, type Publisher } from "../src/publisher.ts";
import { createSchedule, type Schedule } from "../src/schedule.ts";
import { APP_URL, startTestApp, TEST_PUBLISHING, type TestApp } from "./helpers.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Pretend platforms, and everything they were asked. */
const fake = {
  identity: null as Identity | null,
  exchanged: [] as object[],
  jobs: [] as PublishJob[],
  refreshed: [] as string[],
  tokens: { accessToken: "first-access", refreshToken: "renew-1" } as Tokens,
  publish: (async () => ({ done: true, id: "ok", url: "https://platform.test/1" })) as (job: PublishJob) => Promise<PublishResult>,
};
const page: Identity = { id: "me", name: "Asha", accounts: [{ platform: "facebook", externalId: "page1", name: "Shop", token: "page-secret" }] };
const linkedin: Identity = { id: "buf", name: "Asha", accounts: [{ platform: "linkedin", externalId: "li1", name: "Asha K", details: { organizationId: "org" } }] };

const base = {
  identify: async () => fake.identity!,
  publish: async (job: PublishJob) => {
    fake.jobs.push({ ...job });
    return fake.publish(job);
  },
};
const signIn = {
  url: ({ state, challenge }: { state: string; challenge: string }) => `https://platform.test/allow?state=${state}&challenge=${challenge}`,
  exchange: async (request: object) => {
    fake.exchanged.push(request);
    return fake.tokens;
  },
};
const gateways: Gateway[] = [
  { ...base, id: "buffer", acceptsKey: true },
  {
    ...base, id: "meta", acceptsKey: false, signIn,
    refresh: async (token) => {
      fake.refreshed.push(token);
      return { accessToken: `access-${fake.refreshed.length}`, refreshToken: `renew-${fake.refreshed.length + 1}`, expiresAt: new Date(Date.now() + HOUR) };
    },
  },
  { ...base, id: "google", acceptsKey: false },
  { ...base, id: "linkedin", acceptsKey: false, signIn },
];

let t: TestApp;
let schedule: Schedule;
let accounts: AccountStore;
let publisher: Publisher;
let asha: { cookie: string; id: string };
let bilal: { cookie: string; id: string };

beforeAll(async () => {
  t = await startTestApp({ gateways });
  schedule = createSchedule({ db: t.db, limits: TEST_PUBLISHING });
  accounts = createAccountStore({ db: t.db, vault: t.vault, setup: t.publishing });
  publisher = createPublisher({
    db: t.db, vault: t.vault, accounts, setup: t.publishing, media: t.drafts.media, links: createMediaLinks(t.vault, APP_URL),
  });
  const join = async (name: string) => {
    const { cookie } = await t.signUp(name);
    return { cookie, id: (await t.call("GET", "/api/me", { cookie })).json().user.id };
  };
  [asha, bilal] = [await join("Asha"), await join("Bilal")];
});
afterAll(() => t.stop());
beforeEach(async () => {
  await t.db.execute(sql`truncate posts, post_targets, posting_settings, connections, accounts, sign_ins, reviews cascade`);
  await t.db.execute(sql`update users set time_zone = 'UTC'`);
  Object.assign(fake, {
    identity: page, exchanged: [], jobs: [], refreshed: [], tokens: { accessToken: "first-access", refreshToken: "renew-1" },
    publish: async () => ({ done: true, id: "ok", url: "https://platform.test/1" }),
  });
  t.publishChecks.length = 0;
});

const card = { text: "Plan first", name: "", size: "square", background: "#000000", ink: "#ffffff", accent: "#ff0000" };
async function addPost(values: Partial<typeof schema.posts.$inferInsert> = {}, userId = asha.id) {
  const [post] = await t.db
    .insert(schema.posts)
    .values({ userId, autoPicked: false, writing: "ready", hook: "Plan first.", body: "Then build.", card, ...values })
    .returning();
  return post!;
}
const find = async (id: string) => (await t.db.select().from(schema.posts).where(eq(schema.posts.id, id)))[0]!;
const targets = () => t.db.select().from(schema.postTargets).orderBy(schema.postTargets.createdAt);
const as = (user: { cookie: string }) => (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: object) =>
  t.call(method, url, { cookie: user.cookie, ...(body && { body }) });
const decide = (decision: string, post: { id: string; version: number }) =>
  as(asha)("POST", "/api/posts/decide", { decision, posts: [{ id: post.id, version: post.version }] });

/** Goes through the whole sign-in, the way a browser would. */
async function connect(user: { cookie: string } = asha, identity = page) {
  fake.identity = identity;
  const { url } = (await as(user)("POST", "/api/gateways/meta/sign-in", {})).json();
  const state = new URL(url).searchParams.get("state");
  return as(user)("GET", `/api/gateways/meta/callback?code=abc&state=${state}`);
}
const connectLinkedIn = async () => {
  fake.identity = linkedin;
  return as(asha)("POST", "/api/gateways/buffer/key", { key: "buffer-key-12345" });
};
/** An approved post whose time has come, with its targets. */
async function due(changes: Partial<typeof schema.posts.$inferInsert> = {}) {
  const post = await addPost({ status: "approved", approvedAt: new Date(), publishAt: new Date(Date.now() - MINUTE), ...changes });
  await schedule.openDue();
  return post;
}

describe("times", () => {
  it("lists the chosen days and times in order", () => {
    const times = upcomingTimes(new Date("2026-12-18T10:00:00Z"), { weekdays: [1, 5], times: ["18:00", "09:00"], timeZone: "UTC" });
    expect([1, 2, 3, 4].map(() => (times.next().value as Date).toISOString())).toEqual([
      "2026-12-18T18:00:00.000Z", "2026-12-21T09:00:00.000Z", "2026-12-21T18:00:00.000Z", "2026-12-25T09:00:00.000Z",
    ]);
  });

  it("reads a typed time in the user's own zone", () => {
    expect(fromLocal("2026-12-20T09:00", "Asia/Kolkata")!.toISOString()).toBe("2026-12-20T03:30:00.000Z");
    expect(fromLocal("2026-13-40T09:00", "UTC")).toBeNull();
  });
});

describe("connecting accounts", () => {
  it("connects through the platform's own page, and keeps every key encrypted", async () => {
    const response = await connect();
    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(`${APP_URL}/settings/accounts?gateway=meta&result=connected`);
    const list = (await as(asha)("GET", "/api/accounts")).text;
    expect(JSON.parse(list).connections[0]).toMatchObject({ gateway: "meta", status: "working", accounts: [{ name: "Shop", active: true, format: "image" }] });
    const stored = JSON.stringify([await t.db.select().from(schema.connections), await t.db.select().from(schema.accounts)]);
    for (const secret of ["first-access", "renew-1", "page-secret"]) {
      expect(stored).not.toContain(secret);
      expect(list).not.toContain(secret);
    }
  });

  it("shows when to connect again, only where it doesn't renew by itself", async () => {
    await connect();
    const expiresAt = new Date(Date.now() + 60 * 24 * HOUR);
    fake.identity = linkedin;
    fake.tokens = { accessToken: "li-access", expiresAt };
    const { url } = (await as(asha)("POST", "/api/gateways/linkedin/sign-in", {})).json();
    const back = await as(asha)("GET", `/api/gateways/linkedin/callback?code=abc&state=${new URL(url).searchParams.get("state")}`);
    expect(back.headers.location).toBe(`${APP_URL}/settings/accounts?gateway=linkedin&result=connected`);
    const { connections } = (await as(asha)("GET", "/api/accounts")).json();
    expect(connections.map(({ gateway, reconnectBy }: { gateway: string; reconnectBy: string | null }) => [gateway, reconnectBy])).toEqual([
      ["meta", null], ["linkedin", expiresAt.toISOString()],
    ]);
  });

  it("refuses a sign-in that another user started, and one used twice", async () => {
    const { url } = (await as(bilal)("POST", "/api/gateways/meta/sign-in", {})).json();
    const back = `/api/gateways/meta/callback?code=abc&state=${new URL(url).searchParams.get("state")}`;
    expect((await as(asha)("GET", back)).headers.location).toContain("result=expired");
    expect(fake.exchanged).toHaveLength(0);
    expect((await as(bilal)("GET", back)).headers.location).toContain("result=connected");
    expect((await as(bilal)("GET", back)).headers.location).toContain("result=expired");
    expect((await t.call("GET", back)).headers.location).toBe(`${APP_URL}/login`);
    expect(fake.exchanged).toHaveLength(1);
  });

  it("refuses old sign-ins, and explains a cancelled one", async () => {
    const { url } = (await as(asha)("POST", "/api/gateways/meta/sign-in", {})).json();
    const state = new URL(url).searchParams.get("state");
    expect((await as(asha)("GET", `/api/gateways/meta/callback?error=access_denied&state=${state}`)).headers.location).toContain("cancelled");
    await as(asha)("POST", "/api/gateways/meta/sign-in", {});
    await t.db.update(schema.signIns).set({ expiresAt: new Date(0) });
    expect((await as(asha)("GET", `/api/gateways/meta/callback?code=a&state=${state}`)).headers.location).toContain("expired");
  });

  it("updates the same account when it's connected again", async () => {
    await connect();
    const [before] = await t.db.select().from(schema.accounts);
    await as(asha)("PATCH", `/api/accounts/${before!.id}`, { format: "video" });
    await connect(asha, { ...page, accounts: [{ ...page.accounts[0]!, name: "New name" }] });
    const rows = await t.db.select().from(schema.accounts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: before!.id, name: "New name", options: { format: "video" } });
    expect(await t.db.select().from(schema.connections)).toHaveLength(1);
  });

  it("leaves several Pages off until the user chooses", async () => {
    await connect(asha, { ...page, accounts: [page.accounts[0]!, { platform: "facebook", externalId: "page2", name: "Client", token: "x" }] });
    expect((await t.db.select().from(schema.accounts)).map(({ active }) => active)).toEqual([false, false]);
  });

  it("takes a pasted key only where that's allowed, and never mixes it with AI keys", async () => {
    expect((await as(asha)("POST", "/api/gateways/meta/key", { key: "some-long-key-1" })).status).toBe(409);
    expect((await connectLinkedIn()).status).toBe(201);
    const { connections } = (await as(asha)("GET", "/api/accounts")).json();
    expect(connections[0]).toMatchObject({ gateway: "buffer", secretHint: "2345" });
    expect((await as(asha)("GET", "/api/connections")).json().connections).toEqual([]);
    expect((await as(asha)("DELETE", `/api/connections/${connections[0].id}`)).status).toBe(404);
    expect((await as(asha)("POST", "/api/gateways/google/sign-in", {})).status).toBe(409);
  });

  it("keeps users apart", async () => {
    await connect();
    const { connections: [connection] } = (await as(asha)("GET", "/api/accounts")).json();
    const account = connection.accounts[0];
    expect((await as(bilal)("GET", "/api/accounts")).json().connections).toEqual([]);
    expect((await as(bilal)("PATCH", `/api/accounts/${account.id}`, { active: false })).status).toBe(404);
    expect((await as(bilal)("POST", `/api/account-connections/${connection.id}/check`, {})).status).toBe(404);
    expect((await as(bilal)("DELETE", `/api/account-connections/${connection.id}`)).status).toBe(404);
    expect((await as(asha)("DELETE", `/api/account-connections/${connection.id}`)).status).toBe(204);
    expect(await t.db.select().from(schema.accounts)).toHaveLength(0);
  });

  it("offers Instagram images only from a public address", async () => {
    expect(isPublicAddress("http://localhost:3000")).toBe(false);
    expect(isPublicAddress("https://127.0.0.1")).toBe(false);
    expect(formatsFor("instagram", "https://app.example.com")).toEqual(["image", "video"]);
    await connect(asha, { ...page, accounts: [{ platform: "instagram", externalId: "ig", name: "@shop", token: "x" }] });
    const [account] = await t.db.select().from(schema.accounts);
    expect(account!.options.format).toBe("video");
    const refused = await as(asha)("PATCH", `/api/accounts/${account!.id}`, { format: "image" });
    expect(refused.status).toBe(409);
    expect(refused.json().message).toContain("public web address");
  });

  it("renews a key once, even when two posts need it at the same time", async () => {
    fake.tokens = { accessToken: "old", refreshToken: "renew-1", expiresAt: new Date(Date.now() + MINUTE) };
    await connect(asha, { ...page, accounts: [{ platform: "youtube", externalId: "yt", name: "Asha" }] });
    const [account] = await t.db.select().from(schema.accounts);
    const both = await Promise.all([1, 2].map(() => accounts.publishWith(asha.id, account!)));
    expect(both.map(({ token }) => token)).toEqual(["access-1", "access-1"]);
    expect(fake.refreshed).toEqual(["renew-1"]);
    await t.db.update(schema.connections).set({ expiresAt: new Date() });
    await accounts.publishWith(asha.id, account!);
    expect(fake.refreshed).toEqual(["renew-1", "renew-2"]);
  });
});

describe("planning", () => {
  it("gives each approved post the next free time, once there's an account", async () => {
    const [first, second] = [await addPost(), await addPost()];
    await decide("approved", first);
    expect((await find(first.id)).publishAt).toBeNull();
    await connect();
    await decide("approved", second);
    const [a, b] = [(await find(first.id)).publishAt!, (await find(second.id)).publishAt!];
    expect(a < b).toBe(true);
    for (const time of [a, b]) {
      expect(time.toISOString()).toContain("T09:00");
      expect([0, 6]).not.toContain(time.getUTCDay());
    }
  });

  it("never gives two posts the same time when approvals race", async () => {
    await connect();
    const posts = await Promise.all([1, 2, 3, 4, 5].map(() => addPost()));
    await Promise.all([...posts.map((post) => decide("approved", post)), schedule.planAll(), schedule.planAll()]);
    const times = await Promise.all(posts.map(async ({ id }) => (await find(id)).publishAt!.getTime()));
    expect(new Set(times).size).toBe(5);
  });

  it("moves planned posts to new times, but not the ones the user placed", async () => {
    await connect();
    const [usual, placed] = [await addPost(), await addPost()];
    await decide("approved", usual);
    await decide("approved", placed);
    const at = `${new Date(Date.now() + 3 * 24 * HOUR).toISOString().slice(0, 10)}T13:15`;
    expect((await as(asha)("PUT", `/api/posts/${placed.id}/time`, { at })).status).toBe(200);
    const saved = await as(asha)("PUT", "/api/schedule/settings", { weekdays: [0, 1, 2, 3, 4, 5, 6], times: ["20:30", "20:30"], paused: false, timeZone: "Asia/Kolkata" });
    expect(saved.json().settings).toMatchObject({ times: ["20:30"], timeZone: "Asia/Kolkata" });
    expect((await find(usual.id)).publishAt!.toISOString()).toContain("T15:00");
    expect((await find(placed.id)).publishAt!.toISOString()).toBe(`${at}:00.000Z`);
  });

  it("checks typed times and settings", async () => {
    await connect();
    const post = await addPost();
    expect((await as(asha)("PUT", `/api/posts/${post.id}/time`, { at: "2099-01-01T09:00" })).status).toBe(409);
    await decide("approved", post);
    expect((await as(asha)("PUT", `/api/posts/${post.id}/time`, { at: "2020-01-01T09:00" })).json().message).toContain("passed");
    expect((await as(bilal)("PUT", `/api/posts/${post.id}/time`, { at: "2027-01-01T09:00" })).status).toBe(404);
    expect((await as(bilal)("POST", `/api/posts/${post.id}/publish-now`, {})).status).toBe(404);
    const good = { weekdays: [1], times: ["09:00"], paused: false, timeZone: "UTC" };
    for (const bad of [{ weekdays: [] }, { times: [] }, { times: ["25:00"] }, { times: ["01:00", "02:00", "03:00", "04:00"] }, { timeZone: "Mars" }]) {
      expect((await as(asha)("PUT", "/api/schedule/settings", { ...good, ...bad })).status).toBe(400);
    }
  });

  it("takes an approval back until the post goes out", async () => {
    await connect();
    const post = await addPost();
    await decide("approved", post);
    expect((await decide("reopen", post)).status).toBe(200);
    expect(await find(post.id)).toMatchObject({ status: "draft", publishAt: null });

    const out = await due();
    expect((await decide("reopen", out)).json().message).toContain("going out right now");
    expect((await as(asha)("DELETE", `/api/posts/${out.id}`)).status).toBe(409);
    await publisher.run((await targets())[0]!.id);
    expect((await decide("skipped", out)).json().message).toContain("already out");
    expect((await find(out.id)).status).toBe("approved");
  });
});

describe("posting", () => {
  it("sends exactly the approved text to every account that's switched on", async () => {
    await connect();
    await connectLinkedIn();
    const post = await due();
    for (const { id } of await publisher.listDue(10)) await publisher.run(id);
    expect(fake.jobs.map(({ platform, token, text, accountId }) => [platform, token, text, accountId]).sort()).toEqual([
      ["facebook", "page-secret", "Plan first.\n\nThen build.", "page1"], ["linkedin", "buffer-key-12345", "Plan first.\n\nThen build.", "li1"],
    ]);
    expect(fake.jobs[0]!.media.bytes.byteLength).toBeGreaterThan(1000);
    const { past } = (await as(asha)("GET", "/api/schedule")).json();
    expect(past[0]).toMatchObject({ post: { id: post.id }, targets: [{ status: "published", url: "https://platform.test/1" }, { status: "published" }] });
    expect((await as(bilal)("GET", "/api/schedule")).json()).toMatchObject({ past: [], upcoming: [] });
  });

  it("leaves everything alone before its time, while paused, or without approval", async () => {
    await connect();
    await addPost({ status: "approved", publishAt: new Date(Date.now() + HOUR) });
    await addPost({ status: "awaiting_approval", publishAt: new Date(0) });
    await schedule.openDue();
    expect(await targets()).toHaveLength(0);
    await schedule.saveSettings(asha.id, { weekdays: [1], times: ["09:00"], paused: true, timeZone: "UTC" });
    const post = await due();
    expect(await targets()).toHaveLength(0);
    expect((await as(asha)("POST", `/api/posts/${post.id}/publish-now`, {})).json().message).toContain("paused");
  });

  it("opens a post once when two workers look together, and only one sends it", async () => {
    await connect();
    await addPost({ status: "approved", publishAt: new Date(Date.now() - MINUTE) });
    await Promise.all([schedule.openDue(), schedule.openDue(), schedule.openDue()]);
    const [target, ...others] = await targets();
    expect(others).toHaveLength(0);
    await Promise.all([1, 2, 3].map(() => publisher.run(target!.id)));
    expect(fake.jobs).toHaveLength(1);
  });

  it("gives a post that's far too late a new time, instead of posting a pile at once", async () => {
    await connect();
    const post = await due({ publishAt: new Date(Date.now() - 7 * HOUR) });
    expect(await targets()).toHaveLength(0);
    expect((await find(post.id)).publishAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("continues where it stopped after the worker died", async () => {
    await connect();
    await due();
    const [target] = await targets();
    fake.publish = async (job) => {
      await job.save({ sending: true });
      throw new PlatformError("unavailable", { maybeSent: true });
    };
    const next = await publisher.run(target!.id);
    expect(next!.getTime() - Date.now()).toBeGreaterThan(4 * MINUTE);
    const [row] = await targets();
    expect(row).toMatchObject({ status: "publishing", failures: 1 });
    expect(row!.encryptedProgress).not.toContain("sending");
    expect(await publisher.listDue(10)).toEqual([]);
    expect((await publisher.listDue(10, next!)).length).toBe(1);
    fake.publish = async (job) => ({ done: true, id: String(job.progress.sending), url: null });
    await publisher.run(target!.id, next!);
    expect((await targets())[0]).toMatchObject({ status: "published", externalId: "true", error: null, encryptedProgress: null });
  });

  it("gives up after enough tries, and says when it can't be sure", async () => {
    await connect();
    await due();
    const { id } = (await targets())[0]!;
    fake.publish = async (job) => {
      await job.save({ sending: true });
      throw new PlatformError("unavailable", { maybeSent: true });
    };
    let when: Date | null = new Date();
    for (let tries = 0; tries < 3; tries++) when = await publisher.run(id, when!);
    expect(when).toBeNull();
    const [row] = await targets();
    expect(row!.status).toBe("failed");
    expect(row!.error).toContain("couldn't confirm");

    expect((await as(bilal)("POST", `/api/targets/${id}/retry`, {})).status).toBe(404);
    expect((await as(asha)("POST", `/api/targets/${id}/retry`, {})).status).toBe(202);
    // The platform learns that the user was asked to look, for those that can't look themselves.
    fake.publish = async (job) => ({ done: true, id: `${job.progress.sending}/${job.progress.retriedByUser}`, url: null });
    await publisher.run(id);
    expect((await targets())[0]).toMatchObject({ status: "published", externalId: "true/true" });
    expect((await as(asha)("POST", `/api/targets/${id}/retry`, {})).status).toBe(409);
  });

  it("stops at once on a refusal, and one platform's problem doesn't stop another", async () => {
    await connect();
    await connectLinkedIn();
    await due();
    fake.publish = async (job) => {
      if (job.platform === "facebook") throw new PlatformError("reconnect");
      return { done: true, id: "ok", url: null };
    };
    for (const { id } of await publisher.listDue(10)) await publisher.run(id);
    expect(Object.fromEntries((await targets()).map(({ platform, status }) => [platform, status]))).toEqual({ facebook: "failed", linkedin: "published" });
    const { connections } = (await as(asha)("GET", "/api/accounts")).json();
    expect(connections.find(({ gateway }: { gateway: string }) => gateway === "meta")).toMatchObject({ status: "failed" });
  });

  it("waits for slow platforms, but not forever", async () => {
    await connect();
    await due();
    const { id } = (await targets())[0]!;
    fake.publish = async () => ({ done: false, waitMs: 20_000 });
    const start = new Date();
    const next = await publisher.run(id, start);
    expect(next!.getTime() - start.getTime()).toBeLessThan(MINUTE);
    expect((await targets())[0]).toMatchObject({ status: "publishing", failures: 0 });
    expect(await publisher.run(id, new Date(start.getTime() + 31 * MINUTE))).toBeNull();
    expect((await targets())[0]).toMatchObject({ status: "failed" });
  });

  it("fails clearly when the account was disconnected, and works again after reconnecting", async () => {
    await connect();
    await due();
    const { connections: [connection] } = (await as(asha)("GET", "/api/accounts")).json();
    await as(asha)("DELETE", `/api/account-connections/${connection.id}`);
    const { id } = (await targets())[0]!;
    await publisher.run(id);
    expect((await targets())[0]).toMatchObject({ status: "failed", accountId: null });
    expect((await as(asha)("POST", `/api/targets/${id}/retry`, {})).json().message).toContain("no longer connected");
    await connect();
    await as(asha)("POST", `/api/targets/${id}/retry`, {});
    await publisher.run(id);
    expect((await targets())[0]!.status).toBe("published");
  });

  it("posts nothing in test mode", async () => {
    await connect();
    await due();
    const dry = createPublisher({
      db: t.db, vault: t.vault, accounts, media: t.drafts.media, links: createMediaLinks(t.vault, APP_URL),
      setup: { ...t.publishing, limits: { ...TEST_PUBLISHING, dryRun: true } },
    });
    await dry.run((await targets())[0]!.id);
    expect(fake.jobs).toHaveLength(0);
    expect((await as(asha)("GET", "/api/schedule")).json().past[0].targets[0]).toMatchObject({ status: "published", wasTest: true });
  });
});

describe("public images", () => {
  it("opens only with a key we made, for an hour", async () => {
    const post = await addPost();
    const links = createMediaLinks(t.vault, APP_URL);
    const path = (url: string) => url.slice(APP_URL.length);
    const good = await t.call("GET", path(links.cardUrl(asha.id, post.id)));
    expect(good.status).toBe(200);
    expect(good.headers["content-type"]).toBe("image/jpeg");
    expect((await t.call("GET", path(links.cardUrl(asha.id, post.id, Date.now() - 2 * HOUR)))).status).toBe(404);
    expect((await t.call("GET", path(links.cardUrl(bilal.id, post.id)))).status).toBe(404);
    for (const url of ["/api/media/card.jpg", `/api/media/card.jpg?key=${randomUUID()}`, "/api/media/card.jpg?key=a&key=b"]) {
      expect((await t.call("GET", url)).status).toBe(404);
    }
  });
});

it("posts by itself from the queue", async () => {
  await connect();
  const redisUrl = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6380";
  const queue = createPublishQueue(redisUrl, `publishing-test-${randomUUID()}`);
  const jobs = await startPublishJobs({ schedule, publisher, redisUrl, concurrency: 2, queue });
  try {
    let asked = 0;
    fake.publish = async () => (++asked < 3 ? { done: false, waitMs: 50 } : { done: true, id: "ok", url: null });
    const post = await addPost();
    await decide("approved", post);
    expect((await as(asha)("POST", `/api/posts/${post.id}/publish-now`, {})).status).toBe(202);
    expect(t.publishChecks).toHaveLength(1);
    await queue.checkNow();
    await expect.poll(async () => (await targets())[0]?.status, { timeout: 10_000 }).toBe("published");
    expect(asked).toBe(3);
  } finally {
    await jobs.stop();
    await queue.queue.obliterate({ force: true });
    await queue.stop();
  }
});
