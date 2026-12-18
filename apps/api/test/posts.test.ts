import { randomUUID } from "node:crypto";
import { eq, schema, sql } from "@social/db";
import { AiError, type AiErrorKind, type GenerateRequest } from "@social/providers";
import { SourceError, type SourceItem } from "@social/sources";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createConnectionStore } from "../src/connections.ts";
import { startDraftJobs } from "../src/draft-jobs.ts";
import { createDraftWriter, type DraftWriter } from "../src/draft-writer.ts";
import { createPostStore, type PostStore } from "../src/posts.ts";
import { createPreferenceStore } from "../src/preferences.ts";
import { createSchedule } from "../src/schedule.ts";
import type { SourceSetup } from "../src/source-settings.ts";
import { createWriter } from "../src/writer.ts";
import { startTestApp, TEST_LIMITS, TEST_PUBLISHING, type TestApp } from "./helpers.ts";

const LONG = "The team planned the order of the moves before touching any server, and that saved the most time.";
const article = (id: string, extra: Partial<SourceItem> = {}): SourceItem => ({
  externalId: id, kind: "article", title: `Title ${id}`, text: LONG, url: `https://site.test/${id}`,
  publishedAt: new Date("2026-12-10T00:00:00Z"), ...extra,
});

/** The pretend internet: feeds by address, and full articles by link. */
const feeds: Record<string, SourceItem[]> = {};
const pages: Record<string, string> = {};
const read: SourceSetup["read"] = async (type, { address }) => {
  if (type !== "page") {
    return { name: address, address, items: feeds[address] ?? [], ...(address.startsWith("private") && { private: true }) };
  }
  const text = pages[address];
  if (!text) throw new SourceError("refused");
  return { name: address, address, items: [article("page", { text })] };
};

const answer = (body = "Planning first pays off.", extra: object = {}) =>
  JSON.stringify({ hooks: ["One.", "Two.", "Three."], body, hashtags: ["Azure"], cardText: "Plan first.", ...extra });
const ai = { reply: answer(), fails: null as AiErrorKind | null, requests: [] as GenerateRequest[] };

let t: TestApp;
let store: PostStore;
let write: DraftWriter;
let asha: { cookie: string; id: string };
let bilal: { cookie: string; id: string };

beforeAll(async () => {
  t = await startTestApp({ read });
  const preferences = createPreferenceStore(t.db, t.drafts.preferenceLimits);
  store = createPostStore({ db: t.db, preferences, setup: t.drafts, schedule: createSchedule({ db: t.db, limits: TEST_PUBLISHING }) });
  write = createDraftWriter({
    store, preferences, read, readTimeoutMs: TEST_LIMITS.readTimeoutMs, setup: t.drafts,
    writer: createWriter({
      store: createConnectionStore(t.db, t.vault),
      clients: {
        groq: {
          listModels: async () => [],
          generate: async (request) => {
            ai.requests.push(request);
            if (ai.fails) throw new AiError(ai.fails);
            return { text: ai.reply, inputTokens: 1, outputTokens: 1 };
          },
        },
      },
    }),
  });
  const join = async (name: string) => {
    const { cookie } = await t.signUp(name);
    const { id } = (await t.call("GET", "/api/me", { cookie })).json().user;
    await t.call("POST", "/api/connections", { cookie, body: { provider: "groq", label: "My Groq", secret: "groq-test-key-1" } });
    return { cookie, id };
  };
  [asha, bilal] = [await join("Asha"), await join("Bilal")];
});
afterAll(() => t.stop());
beforeEach(async () => {
  await t.db.execute(sql`truncate sources, posts, preferences cascade`);
  for (const record of [feeds, pages]) for (const key of Object.keys(record)) delete record[key];
  Object.assign(ai, { reply: answer(), fails: null, requests: [] });
  t.queued.length = 0;
});

const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: object, user = asha) =>
  t.call(method, url, { cookie: user.cookie, body });
async function addSource(address: string, items: SourceItem[], extra: object = {}): Promise<string> {
  feeds[address] = items;
  const response = await call("POST", "/api/sources", { type: "feed", address, ...extra });
  expect(response.status, response.text).toBe(201);
  return response.json().source.id;
}
const list = async (user = asha) => (await call("GET", "/api/posts", undefined, user)).json();
/** Asks for drafts and writes them, as the worker would. */
async function make(body: object = { count: 1 }) {
  const response = await call("POST", "/api/posts", body);
  expect(response.status, response.text).toBe(201);
  for (const { id } of response.json().posts) await write(asha.id, id);
  return (await list()).posts;
}
const itemsByTitle = async () =>
  Object.fromEntries((await t.db.select().from(schema.items)).map((item) => [item.title, item]));

describe("starting drafts", () => {
  it("saves them as being written, and tells the worker", async () => {
    await addSource("a", [article("1"), article("2")]);
    const { posts } = (await call("POST", "/api/posts", { count: 2 })).json();
    expect(posts.map((p: any) => p.writing)).toEqual(["writing", "writing"]);
    expect(t.queued.map((q) => q.id).sort()).toEqual(posts.map((p: any) => p.id).sort());
  });

  it("takes turns between sources, newest first, and never uses an item twice", async () => {
    await addSource("busy", [1, 2, 3].map((n) => article(`busy${n}`, { publishedAt: new Date(Date.UTC(2026, 11, 10 + n)) })));
    await addSource("quiet", [article("quiet1", { publishedAt: new Date("2026-10-01T00:00:00Z") })]);
    await call("POST", "/api/posts", { count: 2 });
    const used = Object.values(await itemsByTitle()).filter((item) => item.usedAt).map((item) => item.title);
    expect(used.sort()).toEqual(["Title busy3", "Title quiet1"]);
    await Promise.all([call("POST", "/api/posts", { count: 1 }), call("POST", "/api/posts", { count: 1 })]);
    const picked = (await t.db.select().from(schema.posts)).map((post) => post.itemId);
    expect(new Set(picked).size).toBe(4);
    expect((await call("POST", "/api/posts", { count: 1 })).json().message).toMatch(/nothing new/);
  });

  it("leaves out blocked items and short code changes", async () => {
    await addSource("a", [article("blocked"), article("short", { kind: "pull_request", text: "Fix typo" })]);
    const { id } = (await itemsByTitle())["Title blocked"]!;
    await call("PATCH", `/api/items/${id}`, { blocked: true });
    expect((await list()).unusedItems).toBe(0);
    expect((await call("POST", "/api/posts", { count: 1 })).status).toBe(409);
    expect((await call("POST", "/api/posts", { itemId: id })).json().message).toMatch(/blocked/);
  });

  it("can use one source, or one item, and keeps to the limits", async () => {
    await addSource("a", [1, 2, 3, 4, 5].map((n) => article(`a${n}`)));
    const b = await addSource("b", [article("b1", { publishedAt: new Date("2026-12-16T00:00:00Z") }), article("b2")]);
    await call("POST", "/api/posts", { count: 1, sourceId: b });
    expect((await itemsByTitle())["Title b1"]!.usedAt).not.toBeNull();
    const { id } = (await itemsByTitle())["Title a4"]!;
    expect((await call("POST", "/api/posts", { itemId: id })).status).toBe(201);
    expect((await call("POST", "/api/posts", { count: 6 })).status).toBe(400);
    expect((await call("POST", "/api/posts", { count: 5 })).json().message).toMatch(/up to 6 drafts waiting, and you have 2/);
  });

  it("asks for an AI key first", async () => {
    const { cookie } = await t.signUp("Chen");
    const response = await t.call("POST", "/api/posts", { cookie, body: { count: 1 } });
    expect(response.json().message).toMatch(/Add an AI key/);
  });
});

describe("writing", () => {
  it("gives posts from a private repo no link, and tells the AI not to name it", async () => {
    await addSource("private-repo", [article("1")]);
    const [post] = await make();
    expect(post).toMatchObject({ writing: "ready", problems: [], body: "Planning first pays off.\n\n#Azure" });
    expect(JSON.stringify(ai.requests[0])).toContain("never name the repository");
  });

  it("saves a checked draft with its picture and video", async () => {
    await addSource("a", [article("1")]);
    const [post] = await make();
    expect(post).toMatchObject({
      writing: "ready", hook: "One.", hooks: ["One.", "Two.", "Three."], cardText: "Plan first.", problems: [],
      body: "Planning first pays off.\n\n#Azure\n\nSource: https://site.test/1",
      writtenBy: expect.stringMatching(/^My Groq \(/),
    });
    const card = await call("GET", `/api/posts/${post.id}/card.jpg`);
    expect([card.status, card.headers["content-type"]]).toEqual([200, "image/jpeg"]);
    const part = await t.call("GET", `/api/posts/${post.id}/video.mp4`, { cookie: asha.cookie, headers: { range: "bytes=0-99" } });
    expect([part.status, part.headers["content-length"]]).toEqual([206, "100"]);
    const past = await t.call("GET", `/api/posts/${post.id}/video.mp4`, { cookie: asha.cookie, headers: { range: "bytes=999999999-" } });
    expect(past.status).toBe(416);
  });

  it("follows the user's preferences and says whose work it is", async () => {
    await call("PUT", "/api/preferences", { tone: "Dry humour", language: "Tamil", bannedPhrases: ["pays off"] });
    await addSource("a", [article("1")], { mine: true });
    const [post] = await make();
    expect(ai.requests[0]!.system).toMatch(/Tamil[\s\S]*Dry humour[\s\S]*writer's own work/);
    expect(ai.requests).toHaveLength(2);
    expect(post.problems).toEqual(["It uses a phrase you asked to avoid: pays off"]);
  });

  it("opens the article when the feed only has a title", async () => {
    pages["https://site.test/1"] = `${LONG} It is the full article.`;
    await addSource("a", [article("1", { text: "Comments" })]);
    const [post] = await make();
    expect(post.writing).toBe("ready");
    expect(ai.requests[0]!.prompt).toContain("the full article");
  });

  it("moves on to another item when one can't be read, and remembers that", async () => {
    await addSource("a", [
      article("closed", { text: "", publishedAt: new Date("2026-12-16T00:00:00Z") }), article("open"),
    ]);
    const [post] = await make();
    expect(post.source.title).toBe("Title open");
    expect((await itemsByTitle())["Title closed"]).toMatchObject({ thin: true, usedAt: null });
    expect((await call("POST", "/api/posts", { count: 1 })).status).toBe(409);
  });

  it("explains it when nothing can be read, and doesn't swap an item the user chose", async () => {
    await addSource("a", [article("closed", { text: "" }), article("open")]);
    const { id } = (await itemsByTitle())["Title closed"]!;
    const [post] = await make({ itemId: id });
    expect(post).toMatchObject({ writing: "failed", error: expect.stringMatching(/too little text/) });
    expect(ai.requests).toEqual([]);
  });

  it("shows why the AI failed, then works on the next try", async () => {
    await addSource("a", [article("1")]);
    ai.fails = "quota";
    const [failed] = await make();
    expect(failed).toMatchObject({ writing: "failed", error: expect.stringMatching(/used up its limit/) });
    ai.fails = null;
    await call("POST", `/api/posts/${failed.id}/rewrite`, {});
    await write(asha.id, failed.id);
    expect((await list()).posts[0]).toMatchObject({ writing: "ready", error: null });
  });

  it("says so when the reply isn't a post", async () => {
    await addSource("a", [article("1")]);
    ai.reply = "I can't help with that.";
    expect((await make())[0].error).toMatch(/usable post/);
  });

  it("never leaves a draft waiting after a surprise", async () => {
    await addSource("a", [article("1")]);
    const { posts: [post] } = (await call("POST", "/api/posts", { count: 1 })).json();
    const broken = createDraftWriter({
      store, preferences: { get: () => Promise.reject(new Error("secret detail")), save: async () => ({}) as never },
      writer: {} as never, read, readTimeoutMs: 1000, setup: t.drafts,
    });
    await expect(broken(asha.id, post.id)).rejects.toThrow();
    const [after] = (await list()).posts;
    expect(after.writing).toBe("failed");
    expect(after.error).not.toMatch(/secret/);
  });
});

describe("changing a draft", () => {
  it("saves edits and checks them again", async () => {
    await addSource("a", [article("1")]);
    const [post] = await make();
    const edited = (await call("PATCH", `/api/posts/${post.id}`, { hook: "Two.", body: "It took 77 days." })).json().post;
    expect(edited).toMatchObject({ hook: "Two.", body: "It took 77 days." });
    expect(edited.problems).toEqual(["This number isn't in the source: 77", "The link to the source is missing."]);
    const before = (await call("GET", `/api/posts/${post.id}/card.jpg`)).text;
    await call("PATCH", `/api/posts/${post.id}`, { cardText: "A new card" });
    expect((await call("GET", `/api/posts/${post.id}/card.jpg`)).text).not.toBe(before);
  });

  it("rewrites with the user's note, even after the source is deleted", async () => {
    const source = await addSource("a", [article("1")]);
    const [post] = await make();
    await call("DELETE", `/api/sources/${source}`);
    ai.reply = answer("Shorter now.");
    expect((await call("POST", `/api/posts/${post.id}/rewrite`, { note: "Make it shorter" })).json().post.writing).toBe("writing");
    expect((await call("PATCH", `/api/posts/${post.id}`, { hook: "x" })).status).toBe(409);
    expect((await call("POST", `/api/posts/${post.id}/rewrite`, {})).status).toBe(409);
    await write(asha.id, post.id);
    expect(ai.requests.at(-1)!.prompt).toContain("Make it shorter");
    expect((await list()).posts[0].body).toContain("Shorter now.");
  });

  it("frees the item when a draft is deleted before it was written", async () => {
    await addSource("a", [article("1"), article("2")]);
    const [written] = await make();
    const { posts: [empty] } = (await call("POST", "/api/posts", { count: 1 })).json();
    for (const { id } of [written, empty]) expect((await call("DELETE", `/api/posts/${id}`)).status).toBe(204);
    expect((await list()).unusedItems).toBe(1);
  });
});

it("keeps drafts, pictures and preferences private to their owner", async () => {
  await addSource("a", [article("1"), article("2")]);
  const [post] = await make();
  await call("PUT", "/api/preferences", { clientNames: ["Contoso"] });
  const item = (await itemsByTitle())["Title 2"]!;
  const source = (await t.db.select().from(schema.sources))[0]!;
  expect((await list(bilal)).posts).toEqual([]);
  expect((await call("GET", "/api/preferences", undefined, bilal)).json().values.clientNames).toEqual([]);
  const tries = await Promise.all([
    call("PATCH", `/api/posts/${post.id}`, { body: "Stolen" }, bilal),
    call("POST", `/api/posts/${post.id}/rewrite`, {}, bilal),
    call("DELETE", `/api/posts/${post.id}`, undefined, bilal),
    call("GET", `/api/posts/${post.id}/card.jpg`, undefined, bilal),
    call("GET", `/api/posts/${post.id}/video.mp4`, undefined, bilal),
    call("POST", "/api/posts", { itemId: item.id }, bilal),
  ]);
  expect(tries.map((r) => r.status)).toEqual([404, 404, 404, 404, 404, 404]);
  expect((await call("POST", "/api/posts", { count: 1, sourceId: source.id }, bilal)).status).toBe(409);
  expect((await t.call("GET", `/api/posts/${post.id}/card.jpg`)).status).toBe(401);
});

describe("preferences", () => {
  it("start from defaults, and refuse values outside the limits", async () => {
    const first = (await call("GET", "/api/preferences")).json();
    expect(first).toMatchObject({ saved: false, values: { maxLength: 1200 }, limits: { maxLength: { max: 2200 } } });
    expect((await call("PUT", "/api/preferences", { maxLength: 9999 })).json().message).toMatch(/between 300 and 2200/);
    await call("PUT", "/api/preferences", { maxLength: 500, tone: "Calm" });
    expect((await call("GET", "/api/preferences")).json()).toMatchObject({ saved: true, values: { maxLength: 500 } });
  });

  it("survive a limit that changed later", async () => {
    await call("PUT", "/api/preferences", { maxLength: 2000, tone: "Calm" });
    const stricter = createPreferenceStore(t.db, { maxLength: { default: 400, min: 300, max: 1000 } });
    expect((await stricter.get(asha.id)).values).toMatchObject({ maxLength: 400, tone: "Calm" });
  });
});

it("writes through the real queue, including a draft whose job was lost", async () => {
  await addSource("a", [article("1"), article("2")]);
  await call("POST", "/api/posts", { count: 1 });
  const jobs = await startDraftJobs({
    store, write, concurrency: 2, queueName: `test-${randomUUID()}`,
    redisUrl: process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6380",
  });
  try {
    const ready = async () =>
      (await t.db.select().from(schema.posts).where(eq(schema.posts.writing, "ready"))).length;
    // Nothing was queued for this one. The first check finds it.
    await expect.poll(ready, { timeout: 10_000 }).toBe(1);
    await jobs.add((await call("POST", "/api/posts", { count: 1 })).json().posts.map(({ id }: { id: string }) => ({ id, userId: asha.id })));
    await expect.poll(ready, { timeout: 10_000 }).toBe(2);
  } finally {
    await jobs.queue.obliterate({ force: true });
    await jobs.stop();
  }
});
