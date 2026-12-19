import { sql } from "@social/db";
import { SourceError, type SourceItem } from "@social/sources";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SourceSetup } from "../src/source-settings.ts";
import { startTestApp, type TestApp } from "./helpers.ts";

const GOOD = "github_pat_11AAAAgoodtokenforasha0000";
const OTHER = "github_pat_11BBBBgoodtokenforbilal000";

const repo = (full_name: string, more: object = {}) => ({ full_name, size: 10, owner: { login: full_name.split("/")[0] }, ...more });
const BILAL_REPOS = [
  repo("bilal-dev/shop"),
  repo("bilal-dev/fork", { fork: true }),
  repo("bilal-dev/old", { archived: true }),
  repo("bilal-dev/blank", { size: 0 }),
  repo("bilal-dev/added"),
  repo("acme/broken"),
  repo("acme/tools"),
  repo("bilal-dev/blog"),
  repo("bilal-dev/notes"),
];

/** A pretend GitHub that knows two tokens. */
const asked: string[] = [];
const github: typeof fetch = async (url, init) => {
  const token = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
  asked.push(`${String(url)} ${token}`);
  const login = { [GOOD]: "asha-dev", [OTHER]: "bilal-dev" }[token];
  if (!login) return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
  if (String(url).includes("/user/repos") && login === "bilal-dev") return new Response(JSON.stringify(BILAL_REPOS), { status: 200 });
  if (String(url).includes("/user/repos")) {
    return new Response(JSON.stringify([
      { full_name: "asha-dev/erp", private: true, description: "ERP", pushed_at: "2026-12-16T00:00:00Z", owner: { login: "Asha-Dev" } },
      { full_name: "acme/site", private: false, description: null, pushed_at: null, owner: { login: "acme" } },
    ]), { status: 200 });
  }
  return new Response(JSON.stringify({ login }), { status: 200 });
};

const reads: { type: string; githubToken?: string }[] = [];
const item: SourceItem = { externalId: "1", kind: "readme", title: "README", text: "Text", url: "https://github.com/a/b", publishedAt: null };
const read: SourceSetup["read"] = async (type, config, options) => {
  reads.push({ type, githubToken: options?.githubToken });
  // Like the real reader: a private repo only opens with the user's own token.
  const isPrivate = config.address.includes("secret");
  if (isPrivate && !options?.githubToken) throw new SourceError("repo_not_found");
  if (config.address.includes("broken")) throw new SourceError("unavailable");
  return { name: config.address, address: config.address, items: [item], ...(isPrivate && { private: true }) };
};

let t: TestApp;
let asha: { cookie: string };
let bilal: { cookie: string };

beforeAll(async () => {
  t = await startTestApp({ read, githubFetch: github });
  asha = await t.signUp("Asha");
  bilal = await t.signUp("Bilal");
});
afterAll(() => t.stop());
beforeEach(async () => {
  await t.db.execute(sql`truncate sources cascade`);
  await t.db.execute(sql`delete from connections where type = 'source'`);
  asked.length = 0;
  reads.length = 0;
});

const save = (token: string, user = asha) => t.call("PUT", "/api/github-token", { cookie: user.cookie, body: { token } });
const status = async (user = asha) => (await t.call("GET", "/api/github-token", { cookie: user.cookie })).json().token;
const addSource = (type: string, address: string, user = asha) =>
  t.call("POST", "/api/sources", { cookie: user.cookie, body: { type, address } });

describe("a user's own GitHub token", () => {
  it("is checked with GitHub, then shown only by its owner's name and last 4 characters", async () => {
    const response = await save(` ${GOOD} `);
    expect(response.status, response.text).toBe(200);
    expect(response.json().token).toEqual({ login: "asha-dev", hint: "0000" });
    expect(asked).toEqual([`https://api.github.test/user ${GOOD}`]);
    expect(await status()).toMatchObject({ login: "asha-dev", hint: "0000" });
    expect(JSON.stringify(await status())).not.toContain(GOOD);
  });

  it("is kept encrypted", async () => {
    await save(GOOD);
    const rows = await t.db.execute(sql`select encrypted_secret from connections where type = 'source'`);
    expect(JSON.stringify(rows)).not.toContain(GOOD);
  });

  it("is refused, and nothing saved, when GitHub doesn't accept it", async () => {
    const response = await save("github_pat_11CCCCwrongtoken0000000");
    expect(response.status).toBe(400);
    expect(response.json().message).toMatch(/didn't accept/);
    expect(await status()).toBeNull();
  });

  it("explains when a link is pasted instead", async () => {
    const response = await save("https://github.com/Abdul-Razack/GYM_ERP");
    expect(response.status).toBe(400);
    expect(response.json().message).toMatch(/That's a link/);
    expect(asked).toEqual([]);
  });

  it("is used to read that user's GitHub repos, and nothing else", async () => {
    await save(GOOD);
    expect((await addSource("github", "acme/erp")).status).toBe(201);
    expect((await addSource("feed", "https://blog.test")).status).toBe(201);
    expect((await addSource("github", "acme/crm", bilal)).status).toBe(201);
    expect(reads).toEqual([
      { type: "github", githubToken: GOOD },
      { type: "feed", githubToken: undefined },
      // Bilal has no token, so the server's is used.
      { type: "github", githubToken: undefined },
    ]);
  });

  it("replaces the old one when saved again, and each user keeps their own", async () => {
    await save(GOOD);
    await save(OTHER);
    await save(GOOD, bilal);
    expect(await status()).toMatchObject({ login: "bilal-dev", hint: "l000" });
    expect(await status(bilal)).toMatchObject({ login: "asha-dev" });
    const rows = await t.db.execute(sql`select count(*)::int as total from connections where type = 'source'`);
    expect(JSON.stringify(rows)).toContain('"total":2');
  });

  it("can be removed", async () => {
    await save(GOOD);
    expect((await t.call("DELETE", "/api/github-token", { cookie: asha.cookie })).status).toBe(204);
    expect(await status()).toBeNull();
    await addSource("github", "acme/erp");
    expect(reads.at(-1)).toEqual({ type: "github", githubToken: undefined });
  });

  it("lists the repos the token can open, marking the user's own", async () => {
    expect((await t.call("GET", "/api/github-token/repos", { cookie: asha.cookie })).status).toBe(404);
    await save(GOOD);
    const response = await t.call("GET", "/api/github-token/repos", { cookie: asha.cookie });
    expect(response.status).toBe(200);
    expect(response.json().repos).toEqual([
      { name: "asha-dev/erp", private: true, description: "ERP", pushedAt: "2026-12-16T00:00:00Z", mine: true, fork: false, archived: false, empty: false },
      { name: "acme/site", private: false, description: null, pushedAt: null, mine: false, fork: false, archived: false, empty: false },
    ]);
    expect(asked.at(-1)).toBe(`https://api.github.test/user/repos?per_page=100&sort=pushed ${GOOD}`);
  });

  it("adds a private repo only with the user's own token, and marks it private", async () => {
    const refused = await addSource("github", "acme/secret");
    expect(refused.status).toBe(422);
    expect(refused.json().message).toMatch(/If it's private, save a GitHub token/);
    await save(GOOD);
    const added = await addSource("github", "acme/secret");
    expect(added.status).toBe(201);
    expect(added.json().source).toMatchObject({ name: "acme/secret", private: true });
  });

  it("needs a login", async () => {
    expect((await t.call("GET", "/api/github-token")).status).toBe(401);
    expect((await t.call("POST", "/api/github-token/add-all")).status).toBe(401);
  });

  it("adds all the user's repos up to the source limit, leaving out forks, archived, empty and already added ones", async () => {
    const addAll = () => t.call("POST", "/api/github-token/add-all", { cookie: bilal.cookie });
    expect((await addAll()).status).toBe(404);
    await save(OTHER, bilal);
    expect((await addSource("github", "bilal-dev/added", bilal)).status).toBe(201);

    const response = await addAll();
    expect(response.status, response.text).toBe(200);
    const result = response.json();
    // The test limit is 3 sources, and one is already there.
    expect(result.added).toHaveLength(2);
    expect(result.added).toContain("bilal-dev/shop");
    expect(result.skipped).toEqual(expect.arrayContaining([
      { name: "bilal-dev/fork", reason: "It's a fork." },
      { name: "bilal-dev/old", reason: "It's archived." },
      { name: "bilal-dev/blank", reason: "It has nothing in it yet." },
      { name: "acme/broken", reason: expect.any(String) },
    ]));
    expect(result.skipped.map((s: { name: string }) => s.name)).not.toContain("bilal-dev/added");
    expect([...result.added, ...result.noRoom].sort()).toEqual(["acme/tools", "bilal-dev/blog", "bilal-dev/notes", "bilal-dev/shop"]);

    const sources = (await t.call("GET", "/api/sources", { cookie: bilal.cookie })).json().sources;
    expect(sources).toHaveLength(3);
    // Repos the token's owner made are marked as their own.
    expect(sources.find((s: { address: string }) => s.address.endsWith("bilal-dev/shop"))).toMatchObject({ mine: true });
    for (const source of sources.filter((s: { address: string }) => !s.address.endsWith("bilal-dev/added"))) {
      expect(Boolean(source.mine)).toBe(!source.address.includes("acme/"));
    }
    // Only Bilal's sources were touched.
    expect((await t.call("GET", "/api/sources", { cookie: asha.cookie })).json().sources).toEqual([]);
  });
});
