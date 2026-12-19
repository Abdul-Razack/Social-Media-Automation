import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq, schema, sql } from "@social/db";
import { AiError, type AiErrorKind, type GenerateRequest } from "@social/providers";
import { makeBrief, SourceError, type SourceItem } from "@social/sources";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createConnectionStore } from "../src/connections.ts";
import { startDraftJobs } from "../src/draft-jobs.ts";
import { createDraftWriter, type DraftWriter } from "../src/draft-writer.ts";
import { createPostStore, type PostStore } from "../src/posts.ts";
import type { PictureHints } from "../src/pictures.ts";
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
    return {
      // Like the real reader, which adds the short version.
      name: address, address, items: (feeds[address] ?? []).map((item) => ({ ...item, brief: makeBrief(item.text, item.media) })),
      ...(address.startsWith("private") && { private: true }),
      ...(address.startsWith("shown") && { website: "https://shown.example", images: ["https://shown.example/s.png"] }),
    };
  }
  const text = pages[address];
  if (!text) throw new SourceError("refused");
  return { name: address, address, items: [article("page", { text })] };
};

const answer = (body = "Planning first pays off.", extra: object = {}) =>
  JSON.stringify({ hooks: ["One.", "Two.", "Three."], body, hashtags: ["Azure"], cardText: "Plan first.", ...extra });
const ai = { reply: answer(), fails: null as AiErrorKind | null, requests: [] as GenerateRequest[] };
/** Answers like an AI provider, with whatever the test set. */
const fakeGroq = {
  listModels: async () => [],
  generate: async (request: GenerateRequest) => {
    ai.requests.push(request);
    if (ai.fails) throw new AiError(ai.fails);
    return { text: ai.reply, inputTokens: 1, outputTokens: 1 };
  },
};
/** A pretend picture finder: it has a screenshot for any repo with a website. */
const pictures = { saved: "", asked: [] as PictureHints[] };
/** Pretend pictures on the web, by link. */
const web: Record<string, Uint8Array> = {};

let t: TestApp;
let store: PostStore;
let write: DraftWriter;
let asha: { cookie: string; id: string };
let bilal: { cookie: string; id: string };

beforeAll(async () => {
  t = await startTestApp({ read, pictures: web, aiClients: { groq: fakeGroq } });
  const preferences = createPreferenceStore(t.db, t.drafts.preferenceLimits);
  store = createPostStore({ db: t.db, preferences, setup: t.drafts, schedule: createSchedule({ db: t.db, limits: TEST_PUBLISHING }) });
  write = createDraftWriter({
    store, preferences, read, readTimeoutMs: TEST_LIMITS.readTimeoutMs, setup: t.drafts,
    pictures: {
      async find(_userId, hints) {
        pictures.asked.push(hints);
        return hints.website ? { picture: pictures.saved, pictureLabel: new URL(hints.website).hostname } : null;
      },
    },
    writer: createWriter({
      store: createConnectionStore(t.db, t.vault),
      clients: { groq: fakeGroq },
    }),
  });
  const join = async (name: string) => {
    const { cookie } = await t.signUp(name);
    const { id } = (await t.call("GET", "/api/me", { cookie })).json().user;
    await t.call("POST", "/api/connections", { cookie, body: { provider: "groq", label: "My Groq", secret: "groq-test-key-1" } });
    return { cookie, id };
  };
  [asha, bilal] = [await join("Asha"), await join("Bilal")];
  // Any real picture will do for a screenshot.
  const shot = await t.drafts.media.card({ text: "Screen", name: "", background: "#ffffff", ink: "#000000", accent: "#ff0000", width: 1080, height: 1350 });
  pictures.saved = (await t.drafts.media.savePicture(await readFile(shot)))!;
  web["https://shown.example/s.png"] = await readFile(shot);
  web["https://pics.example/team.jpg"] = await readFile(
    await t.drafts.media.card({ text: "Team", name: "", background: "#c03030", ink: "#ffffff", accent: "#ffffff", width: 1080, height: 1080 }),
  );
  web["https://pics.example/tiny.png"] = new Uint8Array([1, 2, 3]);
});
afterAll(() => t.stop());
beforeEach(async () => {
  await t.db.execute(sql`truncate sources, posts, preferences cascade`);
  for (const record of [feeds, pages]) for (const key of Object.keys(record)) delete record[key];
  Object.assign(ai, { reply: answer(), fails: null, requests: [] });
  pictures.asked.length = 0;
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

  it("gives each draft its own instructions, and keeps them in the order asked", async () => {
    await addSource("a", [1, 2, 3].map((n) => article(`${n}`, { publishedAt: new Date(Date.UTC(2026, 11, 10 - n)) })));
    const { posts } = (await call("POST", "/api/posts", { count: 3, notes: ["Tell it as a story", "", "Three short tips"] })).json();
    expect(posts.map((p: any) => p.source?.title ?? p.id)).toHaveLength(3);
    const saved = await t.db.select().from(schema.posts).orderBy(schema.posts.createdAt);
    expect(saved.map((post) => post.id)).toEqual(posts.map((p: any) => p.id));
    expect(saved.map((post) => post.note)).toEqual(["Tell it as a story", null, "Three short tips"]);
    for (const { id } of posts) await write(asha.id, id);
    const prompts = ai.requests.map((request) => request.prompt);
    expect(prompts[0]).toContain("Title 1");
    expect(prompts[0]).toContain("Tell it as a story");
    expect(prompts[1]).not.toContain("instructions for this post");
    expect(prompts[2]).toContain("Three short tips");
    // Written, the note is done with: a plain rewrite later starts fresh.
    expect((await t.db.select().from(schema.posts)).every((post) => post.note === null)).toBe(true);
    const open = await list();
    expect(open.posts.map((p: any) => p.id)).toEqual(posts.map((p: any) => p.id));
    expect((await call("POST", "/api/posts", { count: 1, notes: ["x".repeat(501)] })).status).toBe(400);
  });

  it("shows what the next posts would be about, without using anything up", async () => {
    await addSource("busy", [1, 2].map((n) => article(`busy${n}`, { publishedAt: new Date(Date.UTC(2026, 11, 10 + n)) })));
    const quiet = await addSource("quiet", [article("quiet1", { publishedAt: new Date("2026-10-01T00:00:00Z") })]);
    const { topics } = (await call("GET", "/api/posts/topics")).json();
    expect(topics.map((topic: any) => topic.title)).toEqual(["Title busy2", "Title quiet1", "Title busy1"]);
    expect(topics[0]).toMatchObject({ url: "https://site.test/busy2", sourceName: expect.any(String) });
    expect((await call("GET", `/api/posts/topics?sourceId=${quiet}`)).json().topics.map((topic: any) => topic.title)).toEqual(["Title quiet1"]);
    expect(Object.values(await itemsByTitle()).every((item) => item.usedAt === null)).toBe(true);
    expect((await call("GET", "/api/posts/topics", undefined, bilal)).json().topics).toEqual([]);
  });

  it("writes about the topics chosen, in that order, each with its own instructions", async () => {
    await addSource("a", [article("1"), article("2"), article("3")]);
    const ids = Object.fromEntries(Object.values(await itemsByTitle()).map((item) => [item.title, item.id]));
    const response = await call("POST", "/api/posts", {
      chosen: [{ itemId: ids["Title 3"], note: "Tell it as a story" }, { itemId: ids["Title 1"] }],
    });
    expect(response.status, response.text).toBe(201);
    const { posts } = response.json();
    for (const { id } of posts) await write(asha.id, id);
    expect(ai.requests[0]!.prompt).toContain("Title 3");
    expect(ai.requests[0]!.prompt).toContain("Tell it as a story");
    expect(ai.requests[1]!.prompt).toContain("Title 1");
    expect((await list()).posts.map((post: any) => post.id)).toEqual(posts.map((post: any) => post.id));
    expect((await call("GET", "/api/posts/topics")).json().topics.map((topic: any) => topic.title)).toEqual(["Title 2"]);

    // A used topic, someone else's, or the same one twice: nothing is started.
    const before = (await t.db.select().from(schema.posts)).length;
    for (const chosen of [[{ itemId: ids["Title 2"] }, { itemId: ids["Title 3"] }], [{ itemId: ids["Title 2"] }, { itemId: ids["Title 2"] }]]) {
      const refused = await call("POST", "/api/posts", { chosen });
      expect(refused.status, refused.text).toBeGreaterThanOrEqual(400);
      expect(refused.status).toBeLessThan(500);
    }
    expect((await call("POST", "/api/posts", { chosen: [{ itemId: ids["Title 2"] }] }, bilal)).status).toBeGreaterThanOrEqual(400);
    expect(await t.db.select().from(schema.posts)).toHaveLength(before);
    expect((await itemsByTitle())["Title 2"]!.usedAt).toBeNull();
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
    const small = await call("GET", `/api/posts/${post.id}/card.jpg?size=small`);
    expect([small.status, small.headers["content-type"]]).toEqual([200, "image/jpeg"]);
    expect(Number(small.headers["content-length"])).toBeLessThan(Number(card.headers["content-length"]));
    const part = await t.call("GET", `/api/posts/${post.id}/video.mp4`, { cookie: asha.cookie, headers: { range: "bytes=0-99" } });
    expect([part.status, part.headers["content-length"]]).toEqual([206, "100"]);
    const past = await t.call("GET", `/api/posts/${post.id}/video.mp4`, { cookie: asha.cookie, headers: { range: "bytes=999999999-" } });
    expect(past.status).toBe(416);
  });

  it("gives the AI the short version of a long source, and checks against the full text", async () => {
    const filler = Array.from({ length: 80 }, (_, i) => `Background paragraph ${"words ".repeat(8)}line ${String.fromCharCode(97 + (i % 26))}.`).join("\n");
    const long = `The team moved every server to Azure.\n${filler}\nIt took 12 days in the end.\n$ npm install everything`;
    await addSource("long", [article("1", { text: long, media: [{ url: "https://site.test/screen.png", kind: "image", alt: "The new dashboard" }] })]);
    await make();
    const sent = ai.requests.at(-1)!.prompt;
    expect(sent).toContain("The team moved every server to Azure.");
    expect(sent).toContain("It took 12 days in the end.");
    expect(sent).toContain("Pictures in the source: The new dashboard.");
    expect(sent).not.toContain("npm install");
    expect(sent.length).toBeLessThan(long.length / 2);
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

  it("shows a real picture of the project when there is one, and lets the user switch to the quote card", async () => {
    await addSource("plain", [article("1")]);
    const [plain] = await make();
    expect(plain.picture).toBeNull();
    expect((await call("PATCH", `/api/posts/${plain.id}`, { picture: true })).json().post.picture).toBeNull();

    await t.db.execute(sql`truncate sources, posts cascade`);
    await addSource("shown-repo", [article("2")]);
    const [post] = await make();
    expect(post.picture).toBe(true);
    expect(pictures.asked.at(-1)).toMatchObject({ website: "https://shown.example", images: ["https://shown.example/s.png"] });
    const shown = (await call("GET", `/api/posts/${post.id}/card.jpg`)).text;

    expect((await call("PATCH", `/api/posts/${post.id}`, { picture: false })).json().post.picture).toBe(false);
    const quote = (await call("GET", `/api/posts/${post.id}/card.jpg`)).text;
    expect(quote).not.toBe(shown);
    expect((await call("PATCH", `/api/posts/${post.id}`, { picture: true })).json().post.picture).toBe(true);
    expect((await call("GET", `/api/posts/${post.id}/card.jpg`)).text).toBe(shown);
  });

  it("keeps the picture, and the user's choice, when a post is rewritten", async () => {
    await addSource("shown-repo", [article("1")]);
    const [post] = await make();
    await call("PATCH", `/api/posts/${post.id}`, { picture: false });
    const asked = pictures.asked.length;
    await call("POST", `/api/posts/${post.id}/rewrite`, {});
    await write(asha.id, post.id);
    expect((await list()).posts[0].picture).toBe(false);
    expect(pictures.asked).toHaveLength(asked);
  });

  it("keeps the files of drafts, but not of skipped posts", async () => {
    await addSource("a", [article("1"), article("2")]);
    const [first, second] = await make({ count: 2 });
    await t.db.update(schema.posts).set({ status: "skipped" }).where(eq(schema.posts.id, second.id));
    const cards = await store.cardsInUse();
    expect(cards).toHaveLength(1);
    expect(cards[0]!.text).toBe(first.cardText);
  });

  describe("its picture", () => {
    const card = async (id: string) => (await call("GET", `/api/posts/${id}/card.jpg`)).text;
    const setPicture = (id: string, body: object) => call("PUT", `/api/posts/${id}/picture`, body);

    it("offers the source's pictures, and takes one from a link, the source or the web", async () => {
      await addSource("shown-repo", [article("1")]);
      const [post] = await make();
      const choices = (await call("GET", `/api/posts/${post.id}/pictures`)).json();
      expect(choices).toMatchObject({ pictures: [{ url: "https://shown.example/s.png" }], website: "https://shown.example" });

      const before = await card(post.id);
      const chosen = await setPicture(post.id, { link: "https://pics.example/team.jpg", label: "Our team" });
      expect(chosen.status, chosen.text).toBe(200);
      expect(chosen.json().post).toMatchObject({ picture: true, pictureLabel: "Our team" });
      expect(await card(post.id)).not.toBe(before);

      const refused = await setPicture(post.id, { link: "https://pics.example/tiny.png" });
      expect(refused.status).toBe(422);
      expect(refused.json().message).toMatch(/isn't a picture we can use/);
      expect((await setPicture(post.id, { link: "http://pics.example/team.jpg" })).status).toBe(400);
    });

    it("can fill the card, show another part, or go back to the quote card", async () => {
      await addSource("shown-repo", [article("1")]);
      const [post] = await make();
      const window = await card(post.id);
      const full = (await setPicture(post.id, { style: "full", focus: "center" })).json().post;
      expect(full).toMatchObject({ picture: true, pictureStyle: "full", pictureFocus: "center" });
      const filled = await card(post.id);
      expect(filled).not.toBe(window);
      expect((await setPicture(post.id, { none: true })).json().post.picture).toBe(false);
      expect(await card(post.id)).not.toBe(filled);
      expect((await setPicture(post.id, { style: "full", show: true })).json().post.picture).toBe(true);
      expect(await card(post.id)).toBe(filled);
      expect((await setPicture(post.id, { link: "https://shown.example/s.png", none: true })).status).toBe(400);
    });

    it("takes the user's own upload, and refuses what isn't a picture", async () => {
      await addSource("plain", [article("1")]);
      const [post] = await make();
      expect(post.picture).toBeNull();
      const upload = (body: Uint8Array, type = "image/jpeg") =>
        t.call("POST", `/api/posts/${post.id}/picture/upload`, { cookie: asha.cookie, body: Buffer.from(body), headers: { "content-type": type } });
      const sent = await upload(web["https://pics.example/team.jpg"]!);
      expect(sent.status, sent.text).toBe(200);
      expect(sent.json().post.picture).toBe(true);
      expect((await upload(new TextEncoder().encode("not a picture"))).status).toBe(422);
      expect((await upload(new TextEncoder().encode("<svg/>"), "image/svg+xml")).status).toBe(415);
      // Another user's draft can't be changed.
      const other = await t.call("POST", `/api/posts/${post.id}/picture/upload`, {
        cookie: bilal.cookie, body: Buffer.from(web["https://pics.example/team.jpg"]!), headers: { "content-type": "image/jpeg" },
      });
      expect(other.status).toBe(404);
    });

    it("takes a picture, or no picture, chosen before the post is written", async () => {
      await addSource("a", [article("1"), article("2"), article("3")]);
      const ids = Object.fromEntries(Object.values(await itemsByTitle()).map((item) => [item.title, item.id]));
      const sent = await t.call("POST", "/api/pictures/upload", {
        cookie: asha.cookie, body: Buffer.from(web["https://pics.example/team.jpg"]!), headers: { "content-type": "image/jpeg" },
      });
      expect(sent.status, sent.text).toBe(201);
      const { picture } = sent.json();
      expect(picture).toMatch(/^pic-[a-f\d]{64}\.jpg$/);
      const notPicture = await t.call("POST", "/api/pictures/upload", {
        cookie: asha.cookie, body: Buffer.from("not a picture"), headers: { "content-type": "image/jpeg" },
      });
      expect(notPicture.status).toBe(422);
      const expired = await call("POST", "/api/posts", { chosen: [{ itemId: ids["Title 1"], picture: `pic-${"0".repeat(64)}.jpg` }] });
      expect(expired.status).toBe(422);

      const started = await call("POST", "/api/posts", {
        chosen: [
          { itemId: ids["Title 1"], picture, pictureStyle: "full" },
          { itemId: ids["Title 2"], picture: "none" },
          { itemId: ids["Title 3"] },
        ],
      });
      expect(started.status, started.text).toBe(201);
      // Kept by the hourly clean-up while the post is still being written.
      expect((await t.db.select().from(schema.posts)).some((post) => post.card?.picture === picture)).toBe(true);
      for (const { id } of started.json().posts) await write(asha.id, id);
      const [own, none] = (await list()).posts;
      expect(own).toMatchObject({ picture: true, pictureStyle: "full", cardText: "Plan first." });
      expect(none.picture).not.toBe(true);
      expect(none.cardText).toBe("Plan first.");

      // A picture picked from the web is kept as a link, and checked first.
      await addSource("b", [article("4"), article("5")]);
      const more = Object.fromEntries(Object.values(await itemsByTitle()).map((item) => [item.title, item.id]));
      const dead = await call("POST", "/api/posts", { chosen: [{ itemId: more["Title 4"], picture: "https://pics.example/gone.jpg" }] });
      expect(dead.status).toBe(422);
      expect((await call("POST", "/api/posts", { chosen: [{ itemId: more["Title 4"], picture: "http://pics.example/team.jpg" }] })).status).toBe(400);
      const linked = await call("POST", "/api/posts", { chosen: [{ itemId: more["Title 4"], picture: "https://pics.example/team.jpg" }] });
      expect(linked.status, linked.text).toBe(201);
      await write(asha.id, linked.json().posts[0].id);
      const saved = (await t.db.select().from(schema.posts)).find((post) => post.id === linked.json().posts[0].id)!;
      expect(saved.card).toMatchObject({ picture: "https://pics.example/team.jpg", text: "Plan first." });
    });

    it("shows small previews of web pictures, and asks for a key to search for them", async () => {
      const preview = await call("GET", `/api/pictures/preview?url=${encodeURIComponent("https://pics.example/team.jpg")}`);
      expect([preview.status, preview.headers["content-type"]]).toEqual([200, "image/jpeg"]);
      const large = await call("GET", `/api/pictures/preview?size=large&url=${encodeURIComponent("https://pics.example/team.jpg")}`);
      expect(large.status).toBe(200);
      expect(Number(large.headers["content-length"])).toBeGreaterThan(Number(preview.headers["content-length"]));
      expect((await call("GET", `/api/pictures/preview?url=${encodeURIComponent("https://pics.example/missing.jpg")}`)).status).toBe(404);
      expect((await call("GET", "/api/pictures/search?q=team")).json().problem).toMatch(/Save a web search key/);
    });

    it("shows a topic's own pictures before the post is made, and keeps a screenshot's address", async () => {
      await addSource("a", [article("1", { media: [{ url: "https://shown.example/s.png", kind: "image" }] })]);
      const { topics } = (await call("GET", "/api/posts/topics")).json();
      const choices = await call("GET", `/api/posts/topics/${topics[0].id}/pictures`);
      expect(choices.status, choices.text).toBe(200);
      expect(choices.json()).toMatchObject({ pictures: [{ url: "https://shown.example/s.png" }], website: null });
      expect((await call("GET", `/api/posts/topics/${topics[0].id}/pictures`, undefined, bilal)).status).toBe(404);
      const shot = await call("POST", `/api/posts/topics/${topics[0].id}/screenshot`);
      expect([shot.status, shot.json().message]).toEqual([422, expect.stringMatching(/no website/)]);

      // A kept screenshot can be previewed, and used with its address in the frame.
      const preview = await call("GET", `/api/pictures/preview?url=${pictures.saved}`);
      expect(preview.status).toBe(200);
      const started = await call("POST", "/api/posts", { chosen: [{ itemId: topics[0].id, picture: pictures.saved, pictureLabel: "shop.example" }] });
      expect(started.status, started.text).toBe(201);
      await write(asha.id, started.json().posts[0].id);
      expect((await list()).posts[0]).toMatchObject({ picture: true, pictureLabel: "shop.example" });
    });

    it("asks the AI for picture searches about a topic, without client names", async () => {
      await t.call("PUT", "/api/preferences", { cookie: asha.cookie, body: { clientNames: ["Contoso"] } });
      await addSource("a", [article("1", { title: "Contoso payroll app" }), article("2", { title: "Shift planner" })]);
      const { topics } = (await call("GET", "/api/posts/topics")).json();
      const payroll = topics.find(({ title }: { title: string }) => title.includes("payroll"));
      const planner = topics.find(({ title }: { title: string }) => title.includes("planner"));
      ai.reply = 'Here you go: ["HR dashboard on a laptop", "team checking payslips", "HR dashboard on a laptop", 7, "x"]';
      const ideas = await call("GET", `/api/posts/topics/${payroll.id}/picture-ideas`);
      expect(ideas.json()).toEqual({ ideas: ["HR dashboard on a laptop", "team checking payslips"], problem: null });
      expect(ai.requests.at(-1)!.prompt).not.toContain("Contoso");
      // Asked once: coming back to the topic doesn't wait for the AI again.
      const asked = ai.requests.length;
      ai.reply = '["something else"]';
      expect((await call("GET", `/api/posts/topics/${payroll.id}/picture-ideas`)).json().ideas).toEqual(["HR dashboard on a laptop", "team checking payslips"]);
      expect(ai.requests.length).toBe(asked);
      ai.fails = "invalid_key";
      expect((await call("GET", `/api/posts/topics/${planner.id}/picture-ideas`)).json()).toMatchObject({ ideas: [], problem: expect.any(String) });
      ai.fails = null;
      expect((await call("GET", `/api/posts/topics/${payroll.id}/picture-ideas`, undefined, bilal)).status).toBe(404);
    });

    it("explains when there's no website to photograph", async () => {
      await addSource("plain", [article("1")]);
      const [post] = await make();
      const response = await setPicture(post.id, { screenshot: true });
      expect(response.status).toBe(422);
      expect(response.json().message).toMatch(/no website/);
    });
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
