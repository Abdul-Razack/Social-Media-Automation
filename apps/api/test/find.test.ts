import { sql } from "@social/db";
import { SourceError, type SourceItem } from "@social/sources";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SourceSetup } from "../src/source-settings.ts";
import { startTestApp, type TestApp } from "./helpers.ts";

const BRAVE_KEY = "BSAgoodbravekey12345";

/** Pretend search services. */
const asked: { url: string; headers: Headers; body?: string }[] = [];
const down = new Set<string>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const search: typeof fetch = async (input, init) => {
  const url = String(input);
  asked.push({ url, headers: new Headers(init?.headers), body: init?.body as string | undefined });
  const host = new URL(url).hostname;
  if (down.has(host)) return json({}, 500);
  if (host === "hn.algolia.com") {
    return json({ hits: [
      { title: "Moving to <b>Azure</b>", url: "https://blog.example/azure", points: 120, created_at: "2026-12-01T00:00:00Z" },
      { title: "Ask HN: no link", url: null },
      { title: "Same story", url: "https://dev.to/asha/azure-tips" },
    ] });
  }
  if (host === "dev.to") {
    return json([
      { title: "Azure tips", url: "https://dev.to/asha/azure-tips", description: "Five tips", tag_list: ["azure"], published_timestamp: "2026-12-10T00:00:00Z" },
      { title: "Unrelated", url: "https://dev.to/x/other", description: "Cooking", tag_list: ["food"] },
    ]);
  }
  if (host === "api.github.test") {
    return json({ items: [
      { full_name: "acme/azure-kit", html_url: "https://github.com/acme/azure-kit", description: "Kit", stargazers_count: 42, pushed_at: "2026-12-12T00:00:00Z" },
    ] });
  }
  if (host === "api.search.brave.com") {
    if (new Headers(init?.headers).get("x-subscription-token") !== BRAVE_KEY) return json({}, 401);
    if (url.includes("/images/")) {
      return json({ results: [{ title: "Team at work", url: "https://pics.example/page", properties: { url: "https://pics.example/team.jpg" } }] });
    }
    return json({ web: { results: [{ title: "Azure news", url: "https://news.example/azure", description: "<strong>Azure</strong> news" }] } });
  }
  return json({}, 404);
};

const readme: SourceItem = { externalId: "readme", kind: "readme", title: "README", text: "The kit's README text.", url: "https://github.com/acme/azure-kit", publishedAt: null };
const read: SourceSetup["read"] = async (type, { address }) => {
  if (type === "github") return { name: "acme/azure-kit", address, items: [readme] };
  if (address.includes("blocked")) throw new SourceError("robots");
  return {
    name: "Moving to Azure",
    address,
    items: [{ externalId: "page", kind: "article", title: "Moving to Azure", text: "We moved it all. ".repeat(20), url: address, publishedAt: null }],
  };
};

let t: TestApp;
let asha: { cookie: string };
let bilal: { cookie: string };

beforeAll(async () => {
  t = await startTestApp({ read, searchFetch: search });
  asha = await t.signUp("Asha");
  bilal = await t.signUp("Bilal");
});
afterAll(() => t.stop());
beforeEach(async () => {
  await t.db.execute(sql`truncate sources cascade`);
  await t.db.execute(sql`delete from connections where type = 'source'`);
  asked.length = 0;
  down.clear();
});

const find = (query: string, user = asha) => t.call("GET", `/api/find?${query}`, { cookie: user.cookie });
const saveKey = (key: string, user = asha) =>
  t.call("PUT", "/api/search-key", { cookie: user.cookie, body: { service: "brave", key } });

describe("searching for things to post about", () => {
  it("searches the free places, without repeating a link found twice", async () => {
    const response = await find("q=azure");
    expect(response.status, response.text).toBe(200);
    const { results, problems } = response.json();
    expect(problems).toEqual([]);
    expect(results.map((result: { url: string }) => result.url)).toEqual([
      "https://blog.example/azure", "https://dev.to/asha/azure-tips", "https://github.com/acme/azure-kit",
    ]);
    expect(results[0]).toEqual({
      url: "https://blog.example/azure", title: "Moving to Azure", site: "blog.example", snippet: "120 points on Hacker News",
      publishedAt: "2026-12-01T00:00:00.000Z", from: "hackernews", kind: "page",
    });
    expect(results[2]).toMatchObject({ kind: "repo", snippet: "Kit · 42 stars" });
  });

  it("searches only where asked, newest first when asked", async () => {
    await find("q=azure&places=hackernews&newest=1");
    expect(asked.map(({ url }) => new URL(url).pathname)).toEqual(["/api/v1/search_by_date"]);
  });

  it("still shows what was found when one place is down", async () => {
    down.add("dev.to");
    const { results, problems } = (await find("q=azure")).json();
    expect(results.length).toBeGreaterThan(0);
    expect(problems).toEqual([{ place: "devto", message: expect.stringMatching(/dev.to didn't answer/) }]);
  });

  it("asks for a key before searching the whole web", async () => {
    const { results, problems } = (await find("q=azure&places=web")).json();
    expect(results).toEqual([]);
    expect(problems[0].message).toMatch(/Save a web search key/);
  });

  it("refuses odd searches", async () => {
    expect((await find("q=a")).status).toBe(400);
    expect((await find("q=azure&places=everywhere")).status).toBe(400);
    expect((await t.call("GET", "/api/find?q=azure")).status).toBe(401);
  });
});

describe("a web search key", () => {
  it("is checked with the service, kept encrypted, and used for the user's web searches only", async () => {
    const refused = await saveKey("BSAwrongkey000000000");
    expect(refused.status).toBe(400);
    expect(refused.json().message).toMatch(/didn't accept/);

    const saved = await saveKey(BRAVE_KEY);
    expect(saved.status, saved.text).toBe(200);
    expect(saved.json().key).toEqual({ service: "brave", hint: "2345" });
    const rows = await t.db.execute(sql`select encrypted_secret from connections where provider = 'search'`);
    expect(JSON.stringify(rows)).not.toContain(BRAVE_KEY);
    expect((await t.call("GET", "/api/search-key", { cookie: asha.cookie })).json().key).toMatchObject({ service: "brave", hint: "2345" });

    const { results } = (await find("q=azure&places=web")).json();
    expect(results).toEqual([expect.objectContaining({ url: "https://news.example/azure", snippet: "Azure news", from: "web" })]);
    // Bilal has no key of his own.
    expect((await find("q=azure&places=web", bilal)).json().problems).toHaveLength(1);

    expect((await t.call("DELETE", "/api/search-key", { cookie: asha.cookie })).status).toBe(204);
    expect((await t.call("GET", "/api/search-key", { cookie: asha.cookie })).json().key).toBeNull();
  });

  it("must look like a key", async () => {
    expect((await saveKey("https://brave.com")).status).toBe(400);
    expect(asked).toEqual([]);
  });
});

describe("looking at a result, and using it", () => {
  const preview = (url: string, kind = "page") =>
    t.call("GET", `/api/find/preview?${new URLSearchParams({ url, kind })}`, { cookie: asha.cookie });
  const use = (url: string, kind = "page", user = asha) => t.call("POST", "/api/find/use", { cookie: user.cookie, body: { url, kind } });

  it("shows a readable copy of a page, or a repo's README", async () => {
    expect((await preview("https://blog.example/azure")).json().preview).toMatchObject({ title: "Moving to Azure", url: "https://blog.example/azure" });
    expect((await preview("https://github.com/acme/azure-kit", "repo")).json().preview).toMatchObject({ title: "acme/azure-kit", text: "The kit's README text." });
    const refused = await preview("https://blocked.example/a");
    expect(refused.status).toBe(422);
    expect(refused.json().message).toMatch(/asks apps not to read/);
    expect((await preview("file:///etc/passwd")).status).toBe(400);
  });

  it("adds a page or repo as a source, and gives back the same one when used again", async () => {
    const first = await use("https://blog.example/azure");
    expect(first.status, first.text).toBe(201);
    expect(first.json().source).toMatchObject({ type: "page", address: "https://blog.example/azure", itemCount: 1 });
    const again = await use("https://blog.example/azure");
    expect(again.status).toBe(200);
    expect(again.json().source.id).toBe(first.json().source.id);

    expect((await use("https://github.com/acme/azure-kit", "repo")).json().source).toMatchObject({ type: "github" });
    // Each user has their own.
    expect((await use("https://blog.example/azure", "page", bilal)).status).toBe(201);
  });

  it("explains when no picture of a page can be taken", async () => {
    const response = await t.call("GET", `/api/find/screenshot?url=${encodeURIComponent("https://blog.example/azure")}`, { cookie: asha.cookie });
    expect(response.status).toBe(404);
  });
});

describe("searching for pictures", () => {
  it("remembers a search for a while, so going back to it is instant", async () => {
    expect((await saveKey(BRAVE_KEY)).status).toBe(200);
    const pictures = (q: string, user = asha) => t.call("GET", `/api/pictures/search?q=${encodeURIComponent(q)}`, { cookie: user.cookie });
    const first = (await pictures("team at work")).json();
    expect(first).toMatchObject({ images: [{ url: "https://pics.example/team.jpg", matches: true }], problem: null });
    const asks = () => asked.filter(({ url }) => url.includes("/images/")).length;
    expect(asks()).toBe(1);
    expect((await pictures("  Team   at WORK ")).json()).toEqual(first);
    expect(asks()).toBe(1);
    // Each person's searches are their own, with their own key.
    expect((await pictures("team at work", bilal)).json().problem).toMatch(/key/i);
  });
});
