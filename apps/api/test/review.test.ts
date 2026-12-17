import { randomUUID } from "node:crypto";
import { eq, schema, sql } from "@social/db";
import { TelegramError, type Button, type Telegram, type Update } from "@social/telegram";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { nextWeekly } from "../src/next-time.ts";
import { createPlanStore } from "../src/plans.ts";
import { createPostStore, type PostStore } from "../src/posts.ts";
import { createPreferenceStore } from "../src/preferences.ts";
import { createAnnouncer, createReviewQueue, startReviewJobs } from "../src/review-jobs.ts";
import { createReviewStore, type ReviewStore } from "../src/reviews.ts";
import { createSchedule } from "../src/schedule.ts";
import { createTelegramBot, type TelegramBot } from "../src/telegram-bot.ts";
import { createTelegramLinks, type TelegramLinks } from "../src/telegram-links.ts";
import { startTestApp, TEST_PLANS, TEST_PUBLISHING, TEST_REVIEWS, type TestApp } from "./helpers.ts";

/** A pretend Telegram that keeps what was sent. */
const chat = {
  sent: [] as { id: number; chatId: string; text: string; buttons?: Button[][]; askFor?: string; photo?: boolean }[],
  notes: [] as (string | undefined)[],
  fails: null as TelegramError | null,
  failAfter: Infinity,
};
let nextId = 1;
const send = (message: Omit<(typeof chat.sent)[number], "id">) => {
  if (chat.fails && chat.sent.length >= chat.failAfter) throw chat.fails;
  const id = nextId++;
  chat.sent.push({ id, ...message });
  return { message_id: id, chat: { id: Number(message.chatId), type: "private" } };
};
const telegram = {
  sendMessage: async (chatId, text, extra = {}) => send({ chatId, text, ...extra }),
  sendPhoto: async (chatId) => send({ chatId, text: "", photo: true }),
  setButtons: async (_chatId, messageId, buttons) => {
    chat.sent.find(({ id }) => id === messageId)!.buttons = buttons;
  },
  answerButton: async (_id, text) => void chat.notes.push(text),
} as Partial<Telegram> as Telegram;

const source = {
  kind: "article", title: "A title", text: "The plan took 12 days.", url: "https://site.test/1", publishedAt: null, mine: true,
};
const card = { text: "Plan first", name: "", size: "square", background: "#000000", ink: "#ffffff", accent: "#ff0000" };
const GOOD = "It took 12 days.\n\nSource: https://site.test/1";

let t: TestApp;
let posts: PostStore;
let reviews: ReviewStore;
let links: TelegramLinks;
let bot: TelegramBot;
let asha: { cookie: string; id: string };
let bilal: { cookie: string; id: string };
const waitingAsked: string[] = [];
const toWrite: string[] = [];

beforeAll(async () => {
  t = await startTestApp();
  const schedule = createSchedule({ db: t.db, limits: TEST_PUBLISHING });
  posts = createPostStore({ db: t.db, preferences: createPreferenceStore(t.db, t.drafts.preferenceLimits), setup: t.drafts, schedule });
  reviews = createReviewStore({ db: t.db, posts, limits: TEST_REVIEWS, plans: createPlanStore({ db: t.db, schedule, limits: TEST_PLANS }) });
  links = createTelegramLinks(t.db, 15);
  bot = createTelegramBot({
    db: t.db, telegram, links, posts, media: t.drafts.media, appUrl: "https://app.test", gapMs: 0,
    queueWaiting: async (userId) => void waitingAsked.push(userId),
    queueDrafts: async (list) => void toWrite.push(...list.map(({ id }) => id)),
  });
  const join = async (name: string) => {
    const { cookie } = await t.signUp(name);
    return { cookie, id: (await t.call("GET", "/api/me", { cookie })).json().user.id };
  };
  [asha, bilal] = [await join("Asha"), await join("Bilal")];
});
afterAll(() => t.stop());
beforeEach(async () => {
  await t.db.execute(sql`truncate sources, posts, reviews, review_settings, telegram_chats, telegram_codes, telegram_messages, connections cascade`);
  Object.assign(chat, { sent: [], notes: [], fails: null, failAfter: Infinity });
  waitingAsked.length = toWrite.length = t.queued.length = t.emails.length = 0;
});

type NewPost = Partial<typeof schema.posts.$inferInsert>;
async function addPost(extra: NewPost = {}, user = asha) {
  const [row] = await t.db.insert(schema.posts).values({
    userId: user.id, autoPicked: true, writing: "ready", hook: "Opening.", hooks: ["Opening."], body: GOOD, source, card, ...extra,
  }).returning();
  return row!;
}
const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: object, user = asha) =>
  t.call(method, url, { cookie: user.cookie, body });
const reload = async (id: string) => (await t.db.select().from(schema.posts).where(eq(schema.posts.id, id)))[0]!;
const decide = (decision: string, seen: { id: string; version: number }[], user = asha) =>
  call("POST", "/api/posts/decide", { decision, posts: seen.map(({ id, version }) => ({ id, version })) }, user);

describe("the next weekly time", () => {
  const next = (now: string, weekday: number, time: string, timeZone: string) =>
    nextWeekly(new Date(now), { weekday, time, timeZone }).toISOString();
  it.each([
    // Thursday 17 Dec 2026.
    ["2026-12-17T12:00:00Z", 0, "18:00", "Asia/Kolkata", "2026-12-20T12:30:00.000Z"],
    ["2026-12-17T12:00:00Z", 4, "18:00", "UTC", "2026-12-17T18:00:00.000Z"],
    ["2026-12-17T18:00:00Z", 4, "18:00", "UTC", "2026-12-24T18:00:00.000Z"],
    // Already Friday in Auckland.
    ["2026-12-17T12:00:00Z", 5, "09:00", "Pacific/Auckland", "2026-12-17T20:00:00.000Z"],
    // New York changes its clock on 14 March 2027.
    ["2027-03-08T12:00:00Z", 0, "18:00", "America/New_York", "2027-03-14T22:00:00.000Z"],
    // 02:30 does not exist that night, so an hour earlier is used.
    ["2027-03-08T12:00:00Z", 0, "02:30", "America/New_York", "2027-03-14T06:30:00.000Z"],
  ])("from %s, day %i at %s in %s", (now, weekday, time, zone, expected) =>
    expect(next(now, weekday, time, zone)).toBe(expected));
});

describe("deciding", () => {
  it("approves, skips and reopens", async () => {
    const [a, b] = [await addPost(), await addPost()];
    expect((await decide("approved", [a])).json().posts[0].status).toBe("approved");
    expect((await reload(a.id)).approvedAt).not.toBeNull();
    await decide("skipped", [b]);
    expect((await call("GET", "/api/posts?status=skipped")).json().posts.map((p: any) => p.id)).toEqual([b.id]);
    await decide("reopen", [a, b]);
    expect(await reload(a.id)).toMatchObject({ status: "draft", approvedAt: null });
  });

  it("never approves a version the user hasn't seen, or one being written", async () => {
    const seen = await addPost();
    await call("PATCH", `/api/posts/${seen.id}`, { body: `New words. ${GOOD}` });
    const writing = await addPost({ writing: "writing" });
    const failed = await addPost({ writing: "failed", body: "" });
    expect((await decide("approved", [seen, writing, failed])).json()).toEqual({ posts: [], changed: 3 });
    expect((await reload(seen.id)).status).toBe("draft");
  });

  it("locks approved posts until they're reopened", async () => {
    const post = await addPost({ status: "approved" });
    for (const response of [
      await call("PATCH", `/api/posts/${post.id}`, { body: "x" }),
      await call("PATCH", `/api/posts/${post.id}`, { hook: "x" }),
    ]) expect([response.status, response.json().message]).toEqual([409, expect.stringMatching(/approved/)]);
    await expect(posts.rewrite(asha.id, post.id, null)).rejects.toThrow(/approved/);
  });

  it("doesn't let one user decide for another", async () => {
    const post = await addPost();
    expect((await decide("approved", [post], bilal)).json()).toEqual({ posts: [], changed: 1 });
    expect((await reload(post.id)).status).toBe("draft");
  });

  it("keeps the old text when a rewrite fails", async () => {
    const post = await addPost({ status: "awaiting_approval" });
    await posts.rewrite(asha.id, post.id, "Shorter");
    await posts.saveFailure(asha.id, post.id, "The key has no credit.");
    expect(await reload(post.id)).toMatchObject({ writing: "ready", body: GOOD, error: "The key has no credit." });
    expect((await decide("approved", [post])).json().posts).toHaveLength(1);
  });
});

describe("weekly settings", () => {
  const settings = { enabled: true, weekday: 1, time: "09:00", posts: 2, email: true, timeZone: "Asia/Kolkata" };
  it("start off, and plan the next time once they're on", async () => {
    expect((await call("GET", "/api/review")).json()).toMatchObject({
      settings: { enabled: false, posts: 3, nextAt: null }, latest: null, telegram: { available: true, linkedTo: null },
    });
    const saved = (await call("PUT", "/api/review/settings", settings)).json().settings;
    expect(saved).toMatchObject(settings);
    expect(new Date(saved.nextAt).toISOString()).toMatch(/T03:30:00/);
    expect((await call("PUT", "/api/review/settings", { ...settings, enabled: false })).json().settings.nextAt).toBeNull();
  });
  it.each([[{ posts: 6 }, /1 to 5/], [{ time: "25:00" }, /time/], [{ timeZone: "Mars/Base" }, /time zone/], [{ weekday: 7 }, /./]])(
    "refuse %j", async (bad, message) => {
      const response = await call("PUT", "/api/review/settings", { ...settings, ...bad });
      expect(response.status).toBe(400);
      expect(response.json().message).toMatch(message);
    });

  it("start each user's review once when its time comes", async () => {
    await call("PUT", "/api/review/settings", settings);
    const draft = await addPost();
    const { nextAt } = await reviews.getSettings(asha.id);
    const later = new Date(nextAt!.getTime() + 1000);
    expect(await reviews.startDue(new Date(nextAt!.getTime() - 1000))).toEqual([]);
    await Promise.all([reviews.startDue(later), reviews.startDue(later)]);
    expect(await t.db.select().from(schema.reviews)).toHaveLength(1);
    expect((await reload(draft.id)).reviewId).not.toBeNull();
    expect((await reviews.getSettings(asha.id)).nextAt!.getTime() - nextAt!.getTime()).toBe(7 * 86_400_000);
  });
});

describe("preparing a review", () => {
  it("uses waiting posts first, then drafts, then writes the rest", async () => {
    await call("POST", "/api/connections", { provider: "groq", label: "K", secret: "groq-test-key-1" });
    const [src] = await t.db.insert(schema.sources).values({
      userId: asha.id, type: "feed", address: "a", name: "A", options: { maxAgeDays: 1, refreshHours: 1 }, nextFetchAt: new Date(),
    }).returning();
    await t.db.insert(schema.items).values({
      userId: asha.id, sourceId: src!.id, externalId: "1", kind: "article", title: "T", text: "x".repeat(99), url: "https://s.test/1",
    });
    const waiting = await addPost({ status: "awaiting_approval" });
    const draft = await addPost();
    const failed = await addPost({ writing: "failed", body: "" });
    expect((await call("POST", "/api/review/start")).json().latest).toMatchObject({ status: "preparing", problem: null });
    expect(t.queued).toHaveLength(1);
    expect(t.reviewChecks).toHaveLength(1);
    expect((await call("POST", "/api/review/start")).status).toBe(409);

    expect(await reviews.finishReady()).toEqual([]);
    await t.db.update(schema.posts).set({ writing: "ready", body: GOOD }).where(eq(schema.posts.writing, "writing"));
    expect(await reviews.finishReady()).toHaveLength(1);
    expect(await reviews.finishReady()).toEqual([]);
    expect((await posts.listWaiting(asha.id)).map(({ id }) => id).sort()).toEqual([waiting.id, draft.id, t.queued[0]!.id].sort());
    expect((await reload(failed.id)).status).toBe("draft");
  });

  it("sends what is ready after waiting long enough, and explains the rest", async () => {
    const ready = await addPost();
    const slow = await addPost({ writing: "writing" });
    await reviews.start(asha.id);
    await reviews.finishReady(new Date(Date.now() + 31 * 60_000));
    expect((await reload(ready.id)).status).toBe("awaiting_approval");
    expect(await reload(slow.id)).toMatchObject({ status: "draft", reviewId: null });
    expect((await reviews.latest(asha.id))!.problem).toMatch(/AI key|1 draft isn't finished/);
  });

  it("says why when there is nothing", async () => {
    await reviews.start(asha.id);
    const [done] = await reviews.finishReady();
    await createAnnouncer({ reviews, mailer: { send: async (m) => void t.emails.push(m) }, bot, appUrl: "https://app.test" }).email(asha.id, done!.id);
    expect(t.emails[0]!.subject).toMatch(/couldn't/);
    expect(t.emails[0]!.text).toMatch(/Add an AI key/);
  });
});

describe("telegram", () => {
  const CHAT = 555;
  const say = (text: string, extra: object = {}, from = CHAT, type = "private") =>
    bot.handle({ update_id: 1, message: { message_id: nextId++, chat: { id: CHAT, type }, from: { id: from, username: "asha" }, text, ...extra } } as Update);
  const press = (data: string, messageId = chat.sent.at(-1)!.id, from = CHAT) =>
    bot.handle({ update_id: 1, callback_query: { id: "q", from: { id: from }, data, message: { message_id: messageId, chat: { id: from, type: "private" } } } });
  const link = async (user = asha) => {
    const { url } = (await call("POST", "/api/telegram/link", {}, user)).json();
    await say(`/start ${new URL(url).searchParams.get("start")}`);
    return url as string;
  };
  const button = (label: RegExp) => {
    for (const message of [...chat.sent].reverse()) {
      const found = message.buttons?.flat().find(({ text }) => label.test(text));
      if (found) return { data: found.data, id: message.id };
    }
    throw new Error(`No button ${label}`);
  };
  const click = (label: RegExp) => {
    const { data, id } = button(label);
    return press(data, id);
  };
  const sendAll = () => bot.sendWaiting(asha.id, { intro: "Ready", since: new Date(0) });

  it("links with a code that works once", async () => {
    const url = await link();
    expect(url).toMatch(/^https:\/\/t\.me\/test_bot\?start=[\w-]{32}$/);
    expect((await call("GET", "/api/review")).json().telegram.linkedTo).toBe("@asha");
    await call("DELETE", "/api/telegram/link");
    await say(`/start ${new URL(url).searchParams.get("start")}`);
    expect(chat.sent.at(-1)!.text).toMatch(/expired or was already used/);
    expect(await links.chatOf(asha.id)).toBeNull();
  });

  it("refuses old codes and a chat that belongs to someone else", async () => {
    const { code } = await links.createCode(asha.id);
    await t.db.update(schema.telegramCodes).set({ expiresAt: new Date(0) });
    expect(await links.link(code, { id: "1", name: "x" })).toBe("expired");
    await link();
    await link(bilal);
    expect(chat.sent.at(-1)!.text).toMatch(/already linked to another account/);
    expect(await links.chatOf(bilal.id)).toBeNull();
  });

  it("shows each post with its card, and approves from a button", async () => {
    await link();
    const post = await addPost({ status: "awaiting_approval", problems: [{ kind: "unknown_number", found: "99" }] });
    await sendAll();
    expect(chat.sent.at(-2)!.photo).toBe(true);
    expect(chat.sent.at(-1)!.text).toMatch(/Opening\.[\s\S]*From: A title[\s\S]*isn't in the source: 99/);
    await click(/^Approve$/);
    expect((await reload(post.id)).status).toBe("approved");
    await click(/Undo/);
    expect((await reload(post.id)).status).toBe("draft");
    await click(/^Skip$/);
    expect((await reload(post.id)).status).toBe("skipped");
    for (const row of chat.sent.flatMap((m) => m.buttons ?? []).flat()) expect(Buffer.byteLength(row.data)).toBeLessThanOrEqual(64);
  });

  it("says when an approved post goes out, and why it can't be undone later", async () => {
    await link();
    const post = await addPost({ status: "awaiting_approval" });
    const connectionId = randomUUID();
    await t.db.insert(schema.connections).values({
      id: connectionId, userId: asha.id, type: "platform", provider: "meta", label: "Asha", encryptedSecret: "x", secretHint: "",
    });
    await t.db.insert(schema.accounts).values({
      id: randomUUID(), userId: asha.id, connectionId, platform: "facebook", externalId: "1", name: "Shop",
      options: { format: "image", privacy: "public" }, active: true,
    });
    await sendAll();
    await click(/^Approve$/);
    expect(chat.notes.at(-1)).toMatch(/^Approved\. It goes out on \w{3},? \d+ \w{3},? 09:00\.$/);
    await t.db.insert(schema.postTargets).values({
      userId: asha.id, postId: post.id, platform: "facebook", accountExternalId: "1", accountName: "Shop", status: "published",
      dueAt: new Date(), nextTryAt: new Date(),
    });
    await click(/Undo/);
    expect(chat.notes.at(-1)).toMatch(/already out/);
    expect((await reload(post.id)).status).toBe("approved");
  });

  it("approves all shown posts, except ones with a warning or changed since", async () => {
    await link();
    const clean = [await addPost({ status: "awaiting_approval" }), await addPost({ status: "awaiting_approval" })];
    const changed = await addPost({ status: "awaiting_approval" });
    const warned = await addPost({ status: "awaiting_approval", problems: [{ kind: "too_long" }] });
    await sendAll();
    await posts.edit(asha.id, changed.id, { hook: "Different." });
    await click(/without warnings/);
    expect(chat.notes.at(-1)).toBe("Approved: 2");
    const status = async (id: string) => (await reload(id)).status;
    expect(await Promise.all([...clean, changed, warned].map(({ id }) => status(id)))).toEqual([
      "approved", "approved", "awaiting_approval", "awaiting_approval",
    ]);
  });

  it("won't let an old message approve new text", async () => {
    await link();
    const post = await addPost({ status: "awaiting_approval" });
    await sendAll();
    await posts.edit(asha.id, post.id, { hook: "Different." });
    await click(/^Approve$/);
    expect(chat.notes.at(-1)).toMatch(/has changed/);
    expect((await reload(post.id)).status).toBe("awaiting_approval");
  });

  it("edits by reply, and checks the new text", async () => {
    await link();
    const post = await addPost({ status: "awaiting_approval" });
    await sendAll();
    await click(/^Edit$/);
    const question = chat.sent.at(-1)!;
    expect(question.askFor).toBeTruthy();
    await say("New opening.\n\nIt took 77 days.", { reply_to_message: { message_id: question.id } });
    expect(await reload(post.id)).toMatchObject({ hook: "New opening.", body: "It took 77 days.", status: "awaiting_approval" });
    expect(chat.sent.at(-1)!.text).toMatch(/isn't in the source: 77/);
    await say("Again", { reply_to_message: { message_id: question.id } });
    expect(chat.sent.at(-1)!.text).toMatch(/changed after you pressed/);
  });

  it("rewrites by reply, and sends the new version once", async () => {
    await link();
    const post = await addPost({ status: "awaiting_approval" });
    await sendAll();
    await click(/^Rewrite$/);
    await say("Make it shorter", { reply_to_message: { message_id: chat.sent.at(-1)!.id } });
    expect(await reload(post.id)).toMatchObject({ writing: "writing", note: "Make it shorter" });
    expect(toWrite).toEqual([post.id]);
    await bot.sendRewritten();
    expect(chat.sent.at(-1)!.text).toMatch(/Writing it again/);
    await posts.saveDraft(asha.id, post.id, { hook: "Short.", hooks: ["Short."], body: GOOD, cardText: "x", problems: [] }, { source, card, writtenBy: "K" });
    await bot.sendRewritten();
    expect(chat.sent.at(-1)!.text).toMatch(/^Short\./);
    const total = chat.sent.length;
    await bot.sendRewritten();
    expect(chat.sent).toHaveLength(total);
  });

  it("never offers to approve a post that doesn't fit in a message", async () => {
    await link();
    const post = await addPost({ status: "awaiting_approval", body: "word ".repeat(900) });
    await sendAll();
    expect(chat.sent.at(-1)!.text.length).toBeLessThanOrEqual(4096);
    expect(chat.sent.at(-1)!.text).toMatch(/approve it here: https:\/\/app\.test\/review$/);
    expect(chat.sent.at(-1)!.buttons).toBeUndefined();
    await press("all");
    expect((await reload(post.id)).status).toBe("awaiting_approval");
  });

  it("ignores strangers, groups and other people's posts", async () => {
    await link();
    const post = await addPost({ status: "awaiting_approval" });
    const theirs = await addPost({ status: "awaiting_approval" }, bilal);
    await press(`yes:${post.id}:1`, 1, 999);
    expect(chat.notes.at(-1)).toMatch(/isn't linked/);
    await press(`yes:${theirs.id}:1`);
    expect(chat.notes.at(-1)).toMatch(/no longer exists/);
    const total = chat.sent.length;
    await say("/review", {}, CHAT, "group");
    await say("/review", {}, 999);
    expect([chat.sent.length, waitingAsked]).toEqual([total, []]);
    expect([(await reload(post.id)).status, (await reload(theirs.id)).status]).toEqual(["awaiting_approval", "awaiting_approval"]);
  });

  it("answers /review and /stop", async () => {
    await say("/review");
    expect(chat.sent.at(-1)!.text).toMatch(/isn't linked/);
    await link();
    await say("/review");
    expect(chat.sent.at(-1)!.text).toMatch(/Nothing is waiting/);
    await addPost({ status: "awaiting_approval" });
    await say("/review");
    expect(waitingAsked).toEqual([asha.id]);
    await say("/stop");
    expect(await links.chatOf(asha.id)).toBeNull();
  });

  it("continues where it stopped, and unlinks when the user blocked the bot", async () => {
    await link();
    for (let i = 0; i < 3; i++) await addPost({ status: "awaiting_approval" });
    chat.sent.length = 0;
    chat.fails = new TelegramError(500, "down");
    chat.failAfter = 4;
    await expect(sendAll()).rejects.toThrow();
    chat.fails = null;
    await sendAll();
    expect(chat.sent.filter((m) => m.text.startsWith("Opening."))).toHaveLength(3);
    expect(chat.sent.filter((m) => m.text === "Ready")).toHaveLength(1);

    chat.fails = new TelegramError(403, "blocked");
    chat.failAfter = 0;
    await bot.sendWaiting(asha.id, { intro: "Ready", since: new Date() });
    expect(await links.chatOf(asha.id)).toBeNull();
  });
});

it("runs a whole review through the real queue, by email and Telegram", async () => {
  const redisUrl = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6380";
  await t.db.insert(schema.telegramChats).values({ userId: asha.id, chatId: "777", name: "@asha" });
  await call("PUT", "/api/review/settings", { enabled: true, weekday: 1, time: "09:00", posts: 1, email: true, timeZone: "UTC" });
  await t.db.update(schema.reviewSettings).set({ nextAt: new Date(Date.now() - 1000) });
  await addPost();
  const queue = createReviewQueue(redisUrl, `test-${randomUUID()}`);
  const jobs = await startReviewJobs({
    reviews, bot, redisUrl, queue, queueDrafts: async () => {},
    announcer: createAnnouncer({ reviews, bot, appUrl: "https://app.test", mailer: { send: async (m) => void t.emails.push(m) } }),
  });
  try {
    await expect.poll(() => t.emails.length, { timeout: 10_000 }).toBe(1);
    expect(t.emails[0]!).toMatchObject({ to: "asha@example.com", text: expect.stringMatching(/1 post is waiting[\s\S]*app\.test\/review/) });
    await expect.poll(() => chat.sent.some((m) => m.chatId === "777" && m.text.startsWith("Opening.")), { timeout: 10_000 }).toBe(true);
  } finally {
    await queue.queue.obliterate({ force: true });
    await jobs.stop();
    await queue.stop();
  }
});
