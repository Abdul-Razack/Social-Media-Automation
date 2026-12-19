import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEntries } from "../src/feed.ts";
import { parseRepo } from "../src/github.ts";
import {
  BRIEF_LENGTH, createSafeFetch, createSourceReader, htmlMedia, makeBrief, markdownMedia, type SafeFetch, type SourceErrorKind,
} from "../src/index.ts";
import { isPublicAddress } from "../src/safe-fetch.ts";
import { closestFirst, matchesWords } from "../src/search.ts";
import { htmlToText, markdownToText, webLink } from "../src/text.ts";

const NOW = new Date("2026-12-17T12:00:00Z");
const userAgent = "TestReader/1.0";
const base = { userAgent, timeoutMs: 1000, maxBytes: 50_000, blockedHosts: ["blocked.example"] };
const settings = { maxItems: 30, maxTextLength: 5000, userAgent, githubApiUrl: "https://api.github.test" };

const kindOf = (promise: Promise<unknown>): Promise<SourceErrorKind | "success"> =>
  promise.then(() => "success" as const, (error) => error.kind);

describe("private network protection", () => {
  const safe = createSafeFetch(base);

  it.each([
    "127.0.0.1", "10.0.0.5", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::7f00:1",
  ])("treats %s as private", (address) => expect(isPublicAddress(address)).toBe(false));

  it.each(["140.82.121.4", "2606:4700::1111"])("treats %s as public", (address) =>
    expect(isPublicAddress(address)).toBe(true));

  it.each<[string, SourceErrorKind]>([
    ["http://127.0.0.1/", "not_allowed"],
    ["http://localhost/", "not_allowed"],
    ["http://2130706433/", "not_allowed"],
    ["http://0x7f.1/", "not_allowed"],
    ["http://[::1]/", "not_allowed"],
    ["http://[::ffff:127.0.0.1]/", "not_allowed"],
    ["http://169.254.169.254/latest/meta-data", "not_allowed"],
    ["https://example.com:6380/", "not_allowed"],
    ["https://blocked.example/", "not_allowed"],
    ["https://www.blocked.example./", "not_allowed"],
    ["https://user:pass@example.com/", "bad_address"],
    ["file:///etc/passwd", "bad_address"],
    ["not a link", "bad_address"],
  ])("refuses %s", async (address, kind) => expect(await kindOf(safe(address))).toBe(kind));
});

describe("reading over the network", () => {
  let server: Server;
  let origin: string;
  const requests: { url: string; authorization?: string }[] = [];
  const local = createSafeFetch({ ...base, allowPrivateNetwork: true });

  beforeAll(async () => {
    server = createServer((request, response) => {
      requests.push({ url: request.url!, authorization: request.headers.authorization });
      if (request.url === "/hop") return response.writeHead(302, { location: "/end" }).end();
      if (request.url === "/loop") return response.writeHead(302, { location: "/loop" }).end();
      if (request.url === "/leave") return response.writeHead(302, { location: "https://blocked.example/" }).end();
      if (request.url === "/other-site") {
        return response.writeHead(302, { location: `${origin.replace("127.0.0.1", "localhost")}/end` }).end();
      }
      if (request.url === "/big") return response.end("x".repeat(60_000));
      if (request.url === "/slow") return;
      if (request.url === "/latin") {
        response.setHeader("content-type", "text/html; charset=iso-8859-1");
        return response.end(Buffer.from("caf\u00e9", "latin1"));
      }
      response.end("the end");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it("follows redirects and checks each address", async () => {
    expect(await local(`${origin}/hop`)).toMatchObject({ status: 200, url: `${origin}/end`, text: "the end" });
    expect(await kindOf(local(`${origin}/leave`))).toBe("not_allowed");
    expect(await kindOf(local(`${origin}/loop`))).toBe("unavailable");
  });

  it("never sends a token on to another site", async () => {
    requests.length = 0;
    await local(`${origin}/other-site`, { headers: { authorization: "Bearer secret" } });
    expect(requests.map((r) => r.authorization)).toEqual(["Bearer secret", undefined]);
  });

  it("stops at large and slow pages", async () => {
    expect(await kindOf(local(`${origin}/big`))).toBe("too_large");
    expect(await kindOf(local(`${origin}/slow`))).toBe("unavailable");
  });

  it("reads older character sets", async () => {
    expect((await local(`${origin}/latin`)).text).toBe("café");
  });
});

/** A pretend internet: each address gives a fixed answer. */
function fakeWeb(pages: Record<string, unknown>) {
  const calls: string[] = [];
  const fetch: SafeFetch = async (url) => {
    calls.push(url);
    const key = Object.keys(pages).find((page) => url === page || url.startsWith(`${page}?`));
    const page = key === undefined ? { status: 404, body: "" } : pages[key];
    const { status = 200, body = page, type = "text/html", headers = {} } =
      typeof page === "object" && page !== null && ("body" in page || "status" in page) ? (page as any) : {};
    const all = new Headers({ "content-type": type, ...headers });
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return { status, url, headers: all, text, bytes: new TextEncoder().encode(text) };
  };
  return { read: createSourceReader({ fetch, settings }), calls };
}

describe("github", () => {
  it.each([
    ["https://github.com/acme/erp", "acme/erp"],
    ["github.com/acme/erp.git", "acme/erp"],
    ["acme/erp", "acme/erp"],
    ["https://github.com/acme/erp/pull/4?x=1#y", "acme/erp"],
  ])("understands %s", (address, repo) => expect(parseRepo(address)).toBe(repo));

  it.each(["https://gitlab.com/acme/erp", "acme", "", "acme/..", "../../user"])("refuses %s", (address) =>
    expect(() => parseRepo(address)).toThrow());

  const api = "https://api.github.test/repos/acme/erp";
  const asha = { login: "Asha", type: "User" };
  const bot = { login: "dependabot[bot]", type: "Bot" };
  const commit = (message: string, date: string, author = asha, parents = 1) => ({
    sha: message, html_url: `https://github.com/acme/erp/commit/${message.length}`,
    commit: { message, author: { date } }, author, parents: Array(parents),
  });
  const repo = {
    full_name: "acme/erp", private: false, html_url: "https://github.com/acme/erp",
    description: "An ERP", topics: ["azure"], pushed_at: "2026-12-16T00:00:00Z",
  };
  const pages = {
    [api]: repo,
    [`${api}/readme`]: "# ERP\n\nRuns on Azure.",
    [`${api}/releases`]: [
      { id: 1, name: "v2", tag_name: "v2", body: "Faster", html_url: "https://github.com/r/1", published_at: "2026-12-10T00:00:00Z", draft: false, author: asha },
      { id: 2, name: "old", tag_name: "v1", body: "", html_url: "https://github.com/r/2", published_at: "2025-01-01T00:00:00Z", draft: false, author: asha },
    ],
    [`${api}/pulls`]: [
      { number: 5, title: "Add invoices", body: "<!-- template -->Adds invoices", html_url: "https://github.com/p/5", merged_at: "2026-12-12T00:00:00Z", user: asha },
      { number: 6, title: "Closed, not merged", body: "", html_url: "https://github.com/p/6", merged_at: null, user: asha },
      { number: 7, title: "Bump lodash", body: "", html_url: "https://github.com/p/7", merged_at: "2026-12-12T00:00:00Z", user: bot },
      { number: 8, title: "By someone else", body: "", html_url: "https://github.com/p/8", merged_at: "2026-12-12T00:00:00Z", user: { login: "bilal", type: "User" } },
    ],
    [`${api}/commits`]: [
      commit("Add tax report\n\nLong details", "2026-12-15T10:00:00Z"),
      commit("Fix totals", "2026-12-14T00:00:00Z"),
      commit("Merge branch", "2026-12-14T00:00:00Z", asha, 2),
      commit("Bump x", "2026-12-14T00:00:00Z", bot),
      commit("Sunday work", "2026-12-13T23:00:00Z"),
    ],
  };
  const config = { address: "acme/erp", maxAgeDays: 90 };

  it("collects releases, merged work, weekly commits and the README", async () => {
    const { items, name } = await fakeWeb(pages).read("github", config, { now: NOW });
    expect(name).toBe("acme/erp");
    expect(items.map((item) => item.externalId)).toEqual([
      "readme", "commits:2026-12-14", "commits:2026-12-07", "pull:5", "pull:8", "release:1",
    ]);
    expect(items[0]!.text).toContain("Runs on Azure.");
    expect(items[1]!.text).toBe("- Add tax report\n- Fix totals");
    expect(items.find((item) => item.externalId === "pull:5")!.text).toBe("Adds invoices");
  });

  it("keeps one person's work when asked", async () => {
    const web = fakeWeb(pages);
    const { items } = await web.read("github", { ...config, author: "asha" }, { now: NOW });
    expect(items.map((item) => item.externalId)).not.toContain("pull:8");
    expect(web.calls.find((url) => url.includes("/commits"))).toContain("author=asha");
  });

  it("refuses a private repo, even when the server token can open it", async () => {
    const web = fakeWeb({ ...pages, [api]: { ...repo, private: true } });
    expect(await kindOf(web.read("github", config, { now: NOW }))).toBe("repo_not_found");
    expect(web.calls).toHaveLength(1);
  });

  it("reads a private repo with the user's own token, and says it's private", async () => {
    const web = fakeWeb({ ...pages, [api]: { ...repo, private: true } });
    const result = await web.read("github", config, { now: NOW, githubToken: "users-own-token" });
    expect(result.private).toBe(true);
    expect(result.items.length).toBeGreaterThan(0);
  });

  it("keeps the pictures and videos of each item as links, except in a private repo", async () => {
    const withMedia = {
      ...pages,
      [`${api}/pulls`]: [{ ...pages[`${api}/pulls`][0], body: 'Adds invoices\n\n<img width="900" alt="Invoice screen" src="https://github.com/user-attachments/assets/abc">\n\nhttps://github.com/user-attachments/assets/def\n' }],
    };
    const pull = (await fakeWeb(withMedia).read("github", config, { now: NOW })).items.find((item) => item.externalId === "pull:5")!;
    expect(pull.media).toEqual([
      { url: "https://github.com/user-attachments/assets/abc", kind: "image", alt: "Invoice screen" },
      { url: "https://github.com/user-attachments/assets/def", kind: "video" },
    ]);
    const hidden = await fakeWeb({ ...withMedia, [api]: { ...repo, private: true } }).read("github", config, { now: NOW, githubToken: "t" });
    expect(hidden.items.every((item) => item.media?.length === 0)).toBe(true);
  });

  it("gives the same answer for a missing repo as for a private one", async () => {
    expect(await kindOf(fakeWeb({}).read("github", config, { now: NOW }))).toBe("repo_not_found");
    expect((await fakeWeb(pages).read("github", config, { now: NOW, githubToken: "t" })).private).toBeUndefined();
  });

  it("finds the project's website and README screenshots, and skips badges", async () => {
    const readme = [
      "# ERP", "![build](https://img.shields.io/badge/build-passing-green.svg)",
      "![Dashboard screenshot](docs/dashboard.png)", "![diagram](./docs/flow.png)",
      '<p><img alt="Home page" src="https://github.com/acme/erp/blob/main/shots/home.jpg" width="600"></p>',
      "![logo](logo.png)", "[![Deploy](https://vercel.com/button)](https://vercel.com/new)",
    ].join("\n");
    const web = fakeWeb({ ...pages, [api]: { ...repo, homepage: "erp.acme.test", default_branch: "main" }, [`${api}/readme`]: readme });
    const result = await web.read("github", config, { now: NOW });
    expect(result.website).toBe("https://erp.acme.test/");
    expect(result.images).toEqual([
      "https://raw.githubusercontent.com/acme/erp/main/docs/dashboard.png",
      "https://raw.githubusercontent.com/acme/erp/main/shots/home.jpg",
      "https://raw.githubusercontent.com/acme/erp/main/docs/flow.png",
    ]);
    expect(web.calls.some((url) => url.includes("deployments"))).toBe(false);
  });

  it("uses the latest production deployment when the repo has no website, and gets by without one", async () => {
    const deployed = fakeWeb({
      ...pages,
      [`${api}/deployments`]: [{ id: 7 }],
      [`${api}/deployments/7/statuses`]: [{ state: "success", environment_url: "https://erp-acme.vercel.app" }],
    });
    expect((await deployed.read("github", config, { now: NOW })).website).toBe("https://erp-acme.vercel.app/");
    const refused = fakeWeb({ ...pages, [`${api}/deployments`]: { status: 403, body: {} } });
    const result = await refused.read("github", config, { now: NOW });
    expect(result.website).toBeUndefined();
    expect(result.items.length).toBeGreaterThan(0);
    expect((await fakeWeb({ ...pages, [api]: { ...repo, homepage: "https://github.com/acme/erp" } }).read("github", config, { now: NOW })).website)
      .toBeUndefined();
  });

  it("recognises GitHub's hourly limit", async () => {
    const limited = { [api]: { status: 403, body: {}, headers: { "x-ratelimit-remaining": "0" } } };
    expect(await kindOf(fakeWeb(limited).read("github", config))).toBe("rate_limited");
  });
});

const rss = (items: string) =>
  `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Tech &amp; Co</title><link>https://blog.test</link>${items}</channel></rss>`;

describe("feeds", () => {
  const feed = rss(`
    <item><title>New &lt;b&gt;post&lt;/b&gt;</title><link>https://blog.test/new</link><guid isPermaLink="false">id-1</guid><pubDate>Tue, 15 Dec 2026 10:00:00 GMT</pubDate><description>Short</description><content:encoded><![CDATA[<p>Full text</p><script>bad()</script><p>More</p>]]></content:encoded></item>
    <item><title>Too old</title><link>https://blog.test/old</link><pubDate>Tue, 15 Dec 2020 10:00:00 GMT</pubDate></item>
    <item><title>Bad link</title><link>javascript:alert(1)</link></item>
    <item><title>No date</title><link>/relative</link></item>`);

  it("reads articles, and skips old ones and unsafe links", async () => {
    const result = await fakeWeb({ "https://blog.test/feed": feed }).read(
      "feed", { address: "https://blog.test/feed", maxAgeDays: 30 }, { now: NOW });
    expect(result.name).toBe("Tech & Co");
    expect(result.items.map((item) => [item.externalId, item.title, item.url])).toEqual([
      ["id-1", "New post", "https://blog.test/new"],
      ["https://blog.test/relative", "No date", "https://blog.test/relative"],
    ]);
    expect(result.items[0]!.text).toBe("Full text\nMore");
  });

  it("accepts a link without https://", async () => {
    const result = await fakeWeb({ "https://blog.test/feed": feed }).read("feed", { address: "blog.test/feed", maxAgeDays: 30 });
    expect(result.address).toBe("https://blog.test/feed");
  });

  it("finds the feed when given a site's address", async () => {
    const html = `<html><head>
      <link rel="alternate" type="application/rss+xml" title="Comments Feed" href="/comments/feed">
      <link rel="alternate" type="application/rss+xml" href="/feed"></head><body></body></html>`;
    const web = fakeWeb({ "https://blog.test/": html, "https://blog.test/feed": feed });
    const result = await web.read("feed", { address: "https://blog.test/", maxAgeDays: 30 }, { now: NOW });
    expect(result.address).toBe("https://blog.test/feed");
  });

  it("says when a site has no feed", async () => {
    const web = fakeWeb({ "https://blog.test/": "<html><body>Hi</body></html>" });
    expect(await kindOf(web.read("feed", { address: "https://blog.test/", maxAgeDays: 30 }))).toBe("no_feed");
  });

  it("reads Atom and JSON feeds", () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><id>x</id><updated>2026-12-01T00:00:00Z</updated><entry><id>e1</id><title>Hello</title><link rel="self" href="https://a.test/self"/><link href="https://a.test/1"/><updated>2026-12-01T00:00:00Z</updated><content type="html">&lt;p&gt;Body&lt;/p&gt;</content></entry></feed>`;
    expect(readEntries(atom)!.entries[0]).toMatchObject({ id: "e1", title: "Hello", link: "https://a.test/1", html: "<p>Body</p>" });
    const json = JSON.stringify({
      version: "https://jsonfeed.org/version/1.1", title: "J",
      items: [{ id: "j1", url: "https://j.test/1", title: "Hi", content_text: "Body", date_published: "2026-12-01T00:00:00Z" }],
    });
    expect(readEntries(json)!.entries[0]).toMatchObject({ id: "j1", link: "https://j.test/1", html: "Body" });
  });
});

describe("web pages", () => {
  const address = "https://site.test/post";
  const article = `<html><head><title>My post</title><meta property="article:published_time" content="2026-12-01T00:00:00Z"></head><body><nav>Menu</nav><article><h1>My post</h1>${"<p>This paragraph has enough words to count as a real article for readers.</p>".repeat(8)}</article></body></html>`;
  const read = (pages: Record<string, unknown>) => fakeWeb(pages).read("page", { address, maxAgeDays: 30 }, { now: NOW });

  it("keeps the page's share picture and the article's pictures as links", async () => {
    const withPictures = article
      .replace("</head>", '<meta property="og:image" content="/img/cover.jpg"></head>')
      .replace("</article>", '<img src="/img/screen.png" alt="The new screen"><img src="/pixel.gif" width="1"></article>');
    const { items } = await read({ [address]: withPictures });
    expect(items[0]!.media).toEqual([
      { url: "https://site.test/img/screen.png", kind: "image", alt: "The new screen" },
      { url: "https://site.test/img/cover.jpg", kind: "image", alt: "Main picture" },
    ]);
  });

  it("keeps the article and drops the menu", async () => {
    const { items } = await read({ [address]: article });
    expect(items[0]).toMatchObject({ title: "My post", url: address, publishedAt: new Date("2026-12-01T00:00:00Z") });
    expect(items[0]!.text).not.toContain("Menu");
  });

  it.each<[SourceErrorKind, Record<string, unknown>]>([
    ["robots", { [address]: article, "https://site.test/robots.txt": "User-agent: *\nDisallow: /post" }],
    ["refused", { [address]: { status: 403, body: "" } }],
    ["not_found", {}],
    ["no_article", { [address]: "<html><body><p>Short</p></body></html>" }],
    ["not_text", { [address]: { body: "%PDF", type: "application/pdf" } }],
  ])("reports %s", async (kind, pages) => expect(await kindOf(read(pages))).toBe(kind));
});

it("cuts long text, and counts the same item once", async () => {
  const items = `<item><title>T</title><link>https://b.test/1</link><description>${"word ".repeat(3000)}</description></item>`;
  const result = await fakeWeb({ "https://b.test/f": rss(items + items) }).read("feed", { address: "https://b.test/f", maxAgeDays: 9 });
  expect(result.items).toHaveLength(1);
  expect(result.items[0]!.text.length).toBeLessThanOrEqual(settings.maxTextLength + 1);
});

it("cleans GitHub text without touching code", () => {
  const readme = `<!-- note -->\n<div align="center"><a href="https://x.test">\n<img src="a.png" /></a></div>\n\n[![CI](https://x.test/b.svg)](https://x.test/ci)\n\n# Title\n\nUse \`List<String>\` when a < b. [Docs](https://x.test/d)`;
  expect(markdownToText(readme)).toBe("# Title\n\nUse `List<String>` when a < b. [Docs](https://x.test/d)");
});

it("cleans text and links", () => {
  expect(htmlToText("<p>One</p><p>Two &amp; three</p>\u0000")).toBe("One\nTwo & three");
  expect(webLink("javascript:alert(1)")).toBeNull();
  expect(webLink("data:text/html,x")).toBeNull();
});

describe("pictures and videos as links", () => {
  it("finds video demos and a video's still, and leaves out badges and logos", () => {
    const markdown = [
      "![logo](docs/logo.png)", "[![CI](https://x.test/ci.svg)](https://x.test)",
      "[Watch the demo](https://www.youtube.com/watch?v=abc123XYZ)",
      "![Dashboard](docs/dashboard.png)",
    ].join("\n");
    expect(markdownMedia(markdown, "https://raw.githubusercontent.com/a/b/main/")).toEqual([
      { url: "https://raw.githubusercontent.com/a/b/main/docs/dashboard.png", kind: "image", alt: "Dashboard" },
      { url: "https://img.youtube.com/vi/abc123XYZ/maxresdefault.jpg", kind: "image", alt: "Watch the demo" },
      { url: "https://www.youtube.com/watch?v=abc123XYZ", kind: "video", alt: "Watch the demo" },
    ]);
  });

  it("reads a page's links from the site's root, and a README's from the repo's root", () => {
    expect(htmlMedia('<img src="/api/shot.png" alt="Screen">', "https://a.test/blog/post")[0]!.url).toBe("https://a.test/api/shot.png");
    expect(htmlMedia('<img src="shot.png" alt="Screen">', "https://a.test/blog/post")[0]!.url).toBe("https://a.test/blog/shot.png");
    expect(markdownMedia("![Screen](/docs/shot.png)", "https://raw.githubusercontent.com/a/b/main/")[0]!.url)
      .toBe("https://raw.githubusercontent.com/a/b/main/docs/shot.png");
  });

  it("keeps only https links", () => {
    expect(htmlMedia('<img src="http://a.test/x.png"><img src="data:image/png;base64,AA"><img src="javascript:x">', "https://a.test/")).toEqual([]);
    expect(htmlMedia('<iframe src="https://evil.test/frame"></iframe><iframe src="https://www.youtube.com/embed/abc123XYZ"></iframe>', "https://a.test/"))
      .toContainEqual({ url: "https://www.youtube.com/embed/abc123XYZ", kind: "video" });
  });
});

describe("the short version for the AI", () => {
  it("isn't made for short text without pictures", () => {
    expect(makeBrief("A short note.")).toBeUndefined();
  });

  it("keeps the opening, numbers and points, drops code, and stays short", () => {
    const text = [
      "Billing ERP for optical stores.", "It handles prescriptions and stock.",
      ...Array.from({ length: 60 }, (_, i) => `Filler sentence number words here that says little ${"really ".repeat(6)}`.replace("number", "")),
      "$ pnpm install", "const total = items.reduce((a, b) => a + b, 0);", "| col | col |",
      "Cut billing time from 9 minutes to 3.", "- Works offline",
    ].join("\n");
    const brief = makeBrief(text)!;
    expect(brief.length).toBeLessThanOrEqual(BRIEF_LENGTH);
    expect(brief.startsWith("Billing ERP for optical stores.\nIt handles prescriptions and stock.")).toBe(true);
    expect(brief).toContain("Cut billing time from 9 minutes to 3.");
    expect(brief).toContain("- Works offline");
    expect(brief).not.toMatch(/pnpm install|reduce|\| col/);
    // Every line is the source's own.
    for (const line of brief.split("\n")) expect(text).toContain(line);
  });

  it("says what the pictures show", () => {
    expect(makeBrief("Short.", [{ url: "https://a.test/s.png", kind: "image", alt: "Invoice screen" }]))
      .toBe("Short.\n\nPictures in the source: Invoice screen.");
  });
});

describe("picture search", () => {
  it("puts the pictures that match the most words first, and keeps the rest in order", () => {
    const images = [
      { url: "https://a.test/warehouse.jpg", title: "A big warehouse" },
      { url: "https://a.test/shop-dashboard.png", title: "Online clothing store dashboard" },
      { url: "https://a.test/x.jpg", title: "Clothing rack" },
      { url: "https://a.test/y.jpg", title: "" },
    ];
    expect(closestFirst("online clothing store dashboard", images).map(({ url }) => url)).toEqual([
      "https://a.test/shop-dashboard.png",
      "https://a.test/x.jpg",
      "https://a.test/warehouse.jpg",
      "https://a.test/y.jpg",
    ]);
    expect(closestFirst("a", images)).toEqual(images);
  });

  it("tells a picture of the thing searched for from one that only shares a word", () => {
    const sam = { url: "https://a.test/logo.png", title: "SaM Solutions logo" };
    expect(matchesWords("SmatelSoftwareSolution", sam)).toBe(false);
    expect(matchesWords("SmatelSoftwareSolution", { url: "https://a.test/smatel-software.png", title: "" })).toBe(true);
    expect(matchesWords("HR dashboard on a laptop", { url: "https://a.test/x.jpg", title: "An HR dashboard open on a laptop" })).toBe(true);
    expect(matchesWords("a", sam)).toBe(false);
  });
});
