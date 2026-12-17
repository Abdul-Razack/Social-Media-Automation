import { randomUUID } from "node:crypto";
import { eq, schema, sql } from "@social/db";
import { SourceError, type SourceErrorKind, type SourceItem } from "@social/sources";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.ts";
import { startSourceJobs } from "../src/source-jobs.ts";
import { createSourceSetup, type SourceSetup } from "../src/source-settings.ts";
import { createSourceStore } from "../src/sources.ts";
import { startTestApp, TEST_LIMITS, type TestApp } from "./helpers.ts";

const item = (id: string, extra: Partial<SourceItem> = {}): SourceItem => ({
  externalId: id,
  kind: "article",
  title: `Title ${id}`,
  text: `Text ${id}`,
  url: `https://site.test/${id}`,
  publishedAt: new Date("2026-12-01T00:00:00Z"),
  ...extra,
});

/** What the pretend internet holds. Each test changes it. */
const web: Record<string, SourceItem[] | SourceErrorKind> = {};
const reads: { type: string; address: string; author?: string; maxAgeDays: number }[] = [];
const read: SourceSetup["read"] = async (type, config) => {
  reads.push({ type, ...config });
  const found = web[config.address] ?? "not_found";
  if (typeof found === "string") throw new SourceError(found);
  return { name: `Name of ${config.address}`, address: config.address, items: found };
};

let t: TestApp;
let asha: { cookie: string };
let bilal: { cookie: string };

beforeAll(async () => {
  t = await startTestApp({ read });
  asha = await t.signUp("Asha");
  bilal = await t.signUp("Bilal");
});
afterAll(() => t.stop());
beforeEach(async () => {
  await t.db.execute(sql`truncate sources cascade`);
  for (const key of Object.keys(web)) delete web[key];
  reads.length = 0;
});

const add = async (address: string, extra: object = {}, user = asha) => {
  const response = await t.call("POST", "/api/sources", { cookie: user.cookie, body: { type: "feed", address, ...extra } });
  expect(response.status, response.text).toBe(201);
  return response.json().source;
};
const listItems = async (user = asha, query = "") =>
  (await t.call("GET", `/api/items${query}`, { cookie: user.cookie })).json().items;
const listSources = async (user = asha) =>
  (await t.call("GET", "/api/sources", { cookie: user.cookie })).json().sources;
const patch = (url: string, body: object, user = asha) => t.call("PATCH", url, { cookie: user.cookie, body });
const refresh = (id: string, user = asha) =>
  t.call("POST", `/api/sources/${id}/refresh`, { cookie: user.cookie, body: {} });

describe("adding a source", () => {
  it("reads it, then saves it with its items", async () => {
    web["https://a.test"] = [item("1"), item("2")];
    const source = await add("https://a.test");
    expect(source).toMatchObject({
      type: "feed", name: "Name of https://a.test", active: true, problem: null, itemCount: 2,
      maxAgeDays: 90, refreshHours: 24,
    });
    expect((await listItems()).map((i: any) => i.title).sort()).toEqual(["Title 1", "Title 2"]);
  });

  it("uses the settings the user picks", async () => {
    web["acme/erp"] = [item("1")];
    const source = await add("acme/erp", { type: "github", author: "asha", maxAgeDays: 7, refreshHours: 6 });
    expect(source).toMatchObject({ author: "asha", maxAgeDays: 7, refreshHours: 6 });
    expect(reads).toEqual([{ type: "github", address: "acme/erp", author: "asha", maxAgeDays: 7 }]);
  });

  it("saves nothing when it can't be read, and says why", async () => {
    web["https://a.test"] = "no_feed";
    const response = await t.call("POST", "/api/sources", {
      cookie: asha.cookie, body: { type: "feed", address: "https://a.test" },
    });
    expect(response.status).toBe(422);
    expect(response.json().message).toMatch(/No feed was found/);
    expect(await listSources()).toEqual([]);
  });

  it.each([
    [{ type: "linkedin", address: "x" }, /Choose a type/],
    [{ type: "feed", address: " " }, /Paste a link/],
    [{ type: "feed", address: "https://a.test", maxAgeDays: 9999 }, /between 1 and 365 days/],
    [{ type: "feed", address: "https://a.test", refreshHours: 0 }, /between 1 and 168 hours/],
    [{ type: "github", address: "a/b", author: "not a name" }, /GitHub username/],
  ])("refuses %j", async (body, message) => {
    const response = await t.call("POST", "/api/sources", { cookie: asha.cookie, body });
    expect(response.status).toBe(400);
    expect(response.json().message).toMatch(message);
    expect(reads).toEqual([]);
  });

  it("refuses the same source twice, but lets another user add it", async () => {
    web["https://a.test"] = [item("1")];
    await add("https://a.test");
    const again = await t.call("POST", "/api/sources", {
      cookie: asha.cookie, body: { type: "feed", address: "https://a.test" },
    });
    expect(again.status).toBe(409);
    await add("https://a.test", {}, bilal);
    expect(await listItems(bilal)).toHaveLength(1);
  });

  it("keeps to the limit, even when several are added at once", async () => {
    for (const n of [1, 2, 3, 4, 5]) web[`https://${n}.test`] = [];
    const results = await Promise.all([1, 2, 3, 4, 5].map((n) =>
      t.call("POST", "/api/sources", { cookie: asha.cookie, body: { type: "feed", address: `https://${n}.test` } })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 201, 409, 409]);
  });
});

describe("reading again", () => {
  it("adds new items and updates old ones without copies", async () => {
    web["https://a.test"] = [item("1")];
    const source = await add("https://a.test");
    web["https://a.test"] = [item("1", { title: "Better title" }), item("2")];
    expect((await refresh(source.id)).json().source.itemCount).toBe(2);
    expect((await listItems()).map((i: any) => i.title).sort()).toEqual(["Better title", "Title 2"]);
  });

  it("leaves used items as they were, and keeps blocks", async () => {
    web["https://a.test"] = [item("1"), item("2")];
    const source = await add("https://a.test");
    const items = await listItems();
    const [one, two] = ["Title 1", "Title 2"].map((title) => items.find((i: any) => i.title === title));
    await t.db.update(schema.items).set({ usedAt: new Date() }).where(eq(schema.items.id, one.id));
    expect((await patch(`/api/items/${two.id}`, { blocked: true })).json().item.blocked).toBe(true);

    web["https://a.test"] = [item("1", { title: "Changed" }), item("2", { title: "Changed too" })];
    await refresh(source.id);
    const after = await listItems();
    expect(after.find((i: any) => i.id === one.id).title).toBe("Title 1");
    expect(after.find((i: any) => i.id === two.id)).toMatchObject({ title: "Changed too", blocked: true });
    expect((await patch(`/api/items/${two.id}`, { blocked: false })).json().item.blocked).toBe(false);
  });

  it("keeps one copy of an article found in two sources", async () => {
    web["https://a.test"] = [item("1")];
    web["https://b.test"] = [item("other-id", { url: "https://site.test/1" }), item("3")];
    await add("https://a.test");
    expect((await add("https://b.test")).itemCount).toBe(1);
  });

  it("shows a problem, tries again soon after an outage, then recovers", async () => {
    web["https://a.test"] = [item("1")];
    const source = await add("https://a.test");
    web["https://a.test"] = "unavailable";
    const failed = (await refresh(source.id)).json().source;
    expect(failed).toMatchObject({ itemCount: 1, lastFetchedAt: source.lastFetchedAt });
    expect(failed.problem).toMatch(/isn't answering/);
    const [row] = await t.db.select().from(schema.sources);
    const minutes = (row!.nextFetchAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(58);
    expect(minutes).toBeLessThanOrEqual(60);

    web["https://a.test"] = [item("1")];
    expect((await refresh(source.id)).json().source.problem).toBeNull();
  });
});

describe("changing a source", () => {
  it("renames, pauses and resumes without reading it", async () => {
    web["https://a.test"] = [item("1")];
    const source = await add("https://a.test");
    reads.length = 0;
    const paused = await patch(`/api/sources/${source.id}`, { name: "My blog", active: false });
    expect(paused.json().source).toMatchObject({ name: "My blog", active: false, itemCount: 1 });
    await patch(`/api/sources/${source.id}`, { active: true });
    expect(reads).toEqual([]);
    const [row] = await t.db.select().from(schema.sources);
    expect(row!.nextFetchAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("replaces unused items when it should collect something else", async () => {
    web["acme/erp"] = [item("mine"), item("theirs"), item("blocked")];
    const source = await add("acme/erp", { type: "github" });
    const blocked = (await listItems()).find((i: any) => i.title === "Title blocked");
    await patch(`/api/items/${blocked.id}`, { blocked: true });
    web["acme/erp"] = [item("mine")];
    expect((await patch(`/api/sources/${source.id}`, { author: "asha" })).json().source).toMatchObject({ author: "asha" });
    expect((await listItems()).map((i: any) => i.title).sort()).toEqual(["Title blocked", "Title mine"]);

    const cleared = (await patch(`/api/sources/${source.id}`, { author: null })).json().source;
    expect(cleared.author).toBeUndefined();
  });

  it("keeps everything when the new settings can't be read", async () => {
    web["acme/erp"] = [item("1")];
    const source = await add("acme/erp", { type: "github" });
    web["acme/erp"] = "unavailable";
    expect((await patch(`/api/sources/${source.id}`, { maxAgeDays: 5 })).status).toBe(422);
    expect((await listSources())[0]).toMatchObject({ maxAgeDays: 90, itemCount: 1 });
  });

  it("deletes its items with it", async () => {
    web["https://a.test"] = [item("1")];
    const source = await add("https://a.test");
    expect((await t.call("DELETE", `/api/sources/${source.id}`, { cookie: asha.cookie })).status).toBe(204);
    expect(await listItems()).toEqual([]);
  });
});

describe("items", () => {
  it("lists newest first, a page at a time, for one source if asked", async () => {
    web["https://a.test"] = Array.from({ length: 35 }, (_, n) =>
      item(`${n}`, { publishedAt: n === 0 ? null : new Date(Date.UTC(2026, 10, 1, n)) }));
    web["https://b.test"] = [item("b", { text: "long ".repeat(500) })];
    await add("https://a.test");
    const b = await add("https://b.test");
    const first = (await t.call("GET", "/api/items", { cookie: asha.cookie })).json();
    const second = (await t.call("GET", "/api/items?page=2", { cookie: asha.cookie })).json();
    expect([first.items.length, first.hasMore, second.items.length, second.hasMore]).toEqual([30, true, 6, false]);
    expect(first.items[1].title).toBe("Title 34");
    expect(second.items.at(-1).title).toBe("Title 0");
    const [only] = await listItems(asha, `?source=${b.id}`);
    expect(only.excerpt).toHaveLength(280);
    expect(only).not.toHaveProperty("text");
  });
});

describe("other people's sources", () => {
  it("can't be seen, changed or deleted", async () => {
    web["https://a.test"] = [item("1")];
    const source = await add("https://a.test");
    const [mine] = await listItems();
    reads.length = 0;
    expect(await listSources(bilal)).toEqual([]);
    expect(await listItems(bilal, `?source=${source.id}`)).toEqual([]);
    const tries = await Promise.all([
      refresh(source.id, bilal),
      patch(`/api/sources/${source.id}`, { name: "Stolen", maxAgeDays: 5 }, bilal),
      patch(`/api/items/${mine.id}`, { blocked: true }, bilal),
      t.call("DELETE", `/api/sources/${source.id}`, { cookie: bilal.cookie }),
      refresh("not-an-id"),
    ]);
    expect(tries.map((r) => r.status)).toEqual([404, 404, 404, 404, 404]);
    expect(reads).toEqual([]);
    expect((await listSources())[0].name).toBe("Name of https://a.test");
  });

  it("need a login, and requests from this site", async () => {
    expect((await t.call("GET", "/api/sources")).status).toBe(401);
    expect((await t.call("GET", "/api/items")).status).toBe(401);
    const foreign = await t.call("POST", "/api/sources", {
      cookie: asha.cookie, origin: "https://evil.example", body: { type: "feed", address: "https://a.test" },
    });
    expect(foreign.status).toBe(403);
  });

  it("can't be given items, even by a mistake in our code", async () => {
    web["https://a.test"] = [];
    const source = await add("https://a.test");
    await add("https://a.test", {}, bilal);
    const other = (await t.db.select().from(schema.sources)).find((row) => row.id !== source.id)!;
    await expect(
      t.db.insert(schema.items).values({ ...item("x"), sourceId: source.id, userId: other.userId }),
    ).rejects.toThrow();
  });
});

it("reads due sources through the real queue, and leaves paused ones alone", async () => {
  for (const name of ["due", "paused", "later"]) {
    web[`https://${name}.test`] = [item(name)];
    await add(`https://${name}.test`);
  }
  const past = new Date(Date.now() - 1000);
  await t.db.update(schema.sources).set({ nextFetchAt: past }).where(eq(schema.sources.address, "https://due.test"));
  await t.db.update(schema.sources).set({ nextFetchAt: past, active: false }).where(eq(schema.sources.address, "https://paused.test"));
  web["https://due.test"] = [item("due"), item("new")];
  reads.length = 0;

  const jobs = await startSourceJobs({
    store: createSourceStore({ db: t.db, read, limits: TEST_LIMITS }),
    redisUrl: process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6380",
    checkMinutes: 5,
    concurrency: 2,
    queueName: `test-${randomUUID()}`,
  });
  try {
    // The first check runs as soon as the worker starts.
    await expect.poll(async () => (await listItems()).length, { timeout: 10_000 }).toBe(4);
    expect(reads.map((r) => r.address)).toEqual(["https://due.test"]);
    expect(await createSourceStore({ db: t.db, read, limits: TEST_LIMITS }).listDue(10)).toEqual([]);
  } finally {
    await jobs.queue.obliterate({ force: true });
    await jobs.stop();
  }
});

describe("settings", () => {
  const required = {
    DATABASE_URL: "x", REDIS_URL: "x", MASTER_KEY: "x", SESSION_SECRET: "x".repeat(32),
    APP_URL: "http://localhost:3000", SMTP_URL: "x", MAIL_FROM: "x",
  };

  it("work without any source settings, and follow the ones given", () => {
    expect(createSourceSetup(loadEnv({ ...required, SOURCE_MAX_PER_USER: "" })).limits.maxSources).toBe(20);
    const env = loadEnv({ ...required, SOURCE_MAX_PER_USER: "7", SOURCE_BLOCKED_SITES: "A.com, b.com," });
    expect(createSourceSetup(env).limits.maxSources).toBe(7);
    expect(env.SOURCE_BLOCKED_SITES).toEqual(["a.com", "b.com"]);
  });

  it("refuse a default outside its own range", () => {
    expect(() => loadEnv({ ...required, SOURCE_REFRESH_HOURS: "500" })).toThrow(/SOURCE_REFRESH_HOURS/);
  });
});
