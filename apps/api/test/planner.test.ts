import { randomUUID } from "node:crypto";
import { and, eq, schema, sql } from "@social/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createNoticeSender } from "../src/notices.ts";
import { startPlanJobs } from "../src/plan-jobs.ts";
import { createPlanner, type Planner } from "../src/planner.ts";
import { createPlanStore } from "../src/plans.ts";
import { chooseKinds, createPostStore, type PostStore } from "../src/posts.ts";
import { createPreferenceStore } from "../src/preferences.ts";
import { createReviewStore, type ReviewStore } from "../src/reviews.ts";
import { createSchedule, type Schedule } from "../src/schedule.ts";
import { startTestApp, TEST_PLANS, TEST_PUBLISHING, TEST_REVIEWS, type TestApp } from "./helpers.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A Thursday. The weekly review is on Sunday at 18:00. */
const THURSDAY = new Date("2026-12-17T12:00:00Z");
const plan = { weekdays: [1, 3, 5], times: ["09:00"], timeZone: "UTC", days: 30, mix: { github: 2, internet: 1 }, remind: true };

let t: TestApp;
let posts: PostStore;
let reviews: ReviewStore;
let schedule: Schedule;
let planner: Planner;
let asha: { cookie: string; id: string };
let bilal: { cookie: string; id: string };

beforeAll(async () => {
  t = await startTestApp();
  schedule = createSchedule({ db: t.db, limits: TEST_PUBLISHING });
  // Room for a whole month of drafts.
  const setup = { ...t.drafts, limits: { ...t.drafts.limits, maxOpen: 20 } };
  posts = createPostStore({ db: t.db, preferences: createPreferenceStore(t.db, t.drafts.preferenceLimits), setup, schedule });
  const store = createPlanStore({ db: t.db, schedule, limits: TEST_PLANS });
  reviews = createReviewStore({ db: t.db, posts, limits: TEST_REVIEWS, plans: store });
  planner = createPlanner({ db: t.db, store, posts, reviews, schedule, limits: TEST_PLANS });
  const join = async (name: string) => {
    const { cookie } = await t.signUp(name);
    return { cookie, id: (await t.call("GET", "/api/me", { cookie })).json().user.id as string };
  };
  [asha, bilal] = [await join("Asha"), await join("Bilal")];
});
afterAll(() => t.stop());
beforeEach(async () => {
  await t.db.execute(sql`truncate sources, posts, post_targets, posting_settings, review_settings, reviews, plans, notices, connections, accounts cascade`);
  await t.db.execute(sql`update users set time_zone = 'UTC'`);
  t.emails.length = 0;
  t.queued.length = 0;
});

const card = { text: "Plan first", name: "", size: "square", background: "#000000", ink: "#ffffff", accent: "#ff0000" };

async function addKey(userId = asha.id) {
  await t.db.insert(schema.connections).values({
    id: randomUUID(), userId, type: "ai", provider: "groq", label: "Key", encryptedSecret: "x", secretHint: "1234",
  });
}
async function addSource(type: string, amount: number, userId = asha.id, newest = THURSDAY) {
  const [source] = await t.db
    .insert(schema.sources)
    .values({ userId, type, address: randomUUID(), name: type, options: { maxAgeDays: 90, refreshHours: 24 }, nextFetchAt: new Date() })
    .returning();
  await t.db.insert(schema.items).values(
    Array.from({ length: amount }, (_, index) => ({
      userId, sourceId: source!.id, externalId: String(index), kind: "release", title: `${type} ${index}`, text: "Useful words. ".repeat(20),
      url: "https://example.com", publishedAt: new Date(newest.getTime() - index * HOUR),
    })),
  );
  return source!;
}
const addAccount = async (userId = asha.id) => {
  const [connection] = await t.db.insert(schema.connections).values({
    id: randomUUID(), userId, type: "platform", provider: "buffer", label: "Asha", encryptedSecret: "x", secretHint: "1234",
  }).returning();
  const [account] = await t.db.insert(schema.accounts).values({
    id: randomUUID(), userId, connectionId: connection!.id, platform: "linkedin", externalId: "li1", name: "Asha K", active: true, options: {},
  } as typeof schema.accounts.$inferInsert).returning();
  return account!;
};
/** What the worker does with every draft. */
const writeAll = () => t.db.update(schema.posts).set({ writing: "ready", hook: "Plan first.", body: "Then build.", card }).where(eq(schema.posts.writing, "writing"));
const all = (userId = asha.id) => t.db.select().from(schema.posts).where(eq(schema.posts.userId, userId));
const noticesOf = (userId = asha.id) => t.db.select().from(schema.notices).where(eq(schema.notices.userId, userId));
const kindsOf = async () =>
  (
    await t.db.select({ type: schema.sources.type }).from(schema.posts)
      .innerJoin(schema.items, eq(schema.items.id, schema.posts.itemId)).innerJoin(schema.sources, eq(schema.sources.id, schema.items.sourceId))
  ).map(({ type }) => type).sort();
const as = (user: { cookie: string }) => (method: "GET" | "PUT" | "POST" | "DELETE", url: string, body?: object) =>
  t.call(method, url, { cookie: user.cookie, ...(body && { body }) });

describe("the mix", () => {
  const free = { github: 100, internet: 100 };
  it("keeps the pattern, also from one batch to the next", () => {
    const first = chooseKinds(4, { github: 2, internet: 1 }, free, []);
    expect(first).toEqual(["github", "github", "internet", "github"]);
    expect(chooseKinds(5, { github: 2, internet: 1 }, free, first)).toEqual(["github", "internet", "github", "github", "internet"]);
    expect(chooseKinds(4, { github: 1, internet: 1 }, free, [])).toEqual(["github", "internet", "github", "internet"]);
  });

  it("fills in with the other kind when one runs out, but never with one set to 0", () => {
    expect(chooseKinds(4, { github: 2, internet: 1 }, { github: 1, internet: 9 }, [])).toEqual(["github", "internet", "internet", "internet"]);
    expect(chooseKinds(3, { github: 1, internet: 0 }, { github: 2, internet: 0 }, [])).toEqual(["github", "github"]);
  });

  it("gives a quiet source its turn next to a busy one", async () => {
    await addKey();
    const busy = await addSource("feed", 30);
    const quiet = await addSource("page", 3, asha.id, new Date(THURSDAY.getTime() - 20 * DAY));
    for (let day = 0; day < 4; day++) await posts.start(asha.id, { count: 1, mix: { github: 1, internet: 1 } });
    const used = await t.db.select().from(schema.items).where(sql`used_at is not null`);
    expect(used.filter(({ sourceId }) => sourceId === busy.id)).toHaveLength(2);
    expect(used.filter(({ sourceId }) => sourceId === quiet.id)).toHaveLength(2);
  });
});

describe("starting a plan", () => {
  it("prepares this week's posts, keeps drafts ahead, and switches the weekly review on", async () => {
    await addKey();
    await addSource("github", 20);
    await addSource("feed", 20);
    const work = await planner.save(asha.id, plan, THURSDAY);
    expect(work).toHaveLength(TEST_PLANS.draftsAhead);
    expect(await kindsOf()).toEqual(["feed", "github", "github", "github"]);
    expect(await reviews.getSettings(asha.id)).toMatchObject({ enabled: true, weekday: 0, time: "18:00" });
    expect((await planner.get(asha.id))!.endsAt).toEqual(new Date(THURSDAY.getTime() + 30 * DAY));
    expect((await planner.get(asha.id))!.problem).toBeNull();
  });

  it("asks one review for exactly the free times until the next one", async () => {
    await addKey();
    await addSource("github", 20);
    await planner.save(asha.id, plan, THURSDAY);
    const store = createPlanStore({ db: t.db, schedule, limits: TEST_PLANS });
    const running = (await planner.get(asha.id))!;
    const sunday = new Date("2026-12-20T18:00:00Z");
    expect(await store.wanted(asha.id, running, sunday, THURSDAY)).toBe(1); // Friday
    expect(await store.wanted(asha.id, running, new Date("2026-12-27T18:00:00Z"), sunday)).toBe(3);
    // Nothing is free before this review, so it's about the week after.
    expect(await store.wanted(asha.id, running, sunday, new Date("2026-12-19T12:00:00Z"))).toBe(3);
    // Only Wednesday and Friday are left before the plan ends.
    expect(await store.wanted(asha.id, { ...running, endsAt: new Date("2026-12-26T00:00:00Z") }, new Date("2026-12-27T18:00:00Z"), new Date("2026-12-21T10:00:00Z"))).toBe(2);
  });

  it("says what's missing instead of failing", async () => {
    await planner.save(asha.id, plan, THURSDAY);
    expect((await planner.get(asha.id))!.problem).toMatch(/AI key/);
    await addKey();
    await planner.fill(asha.id, THURSDAY);
    expect((await planner.get(asha.id))!.problem).toMatch(/nothing new/);
    await addSource("feed", 2);
    expect(await planner.fill(asha.id, THURSDAY)).toHaveLength(2);
    expect((await planner.get(asha.id))!.problem).toMatch(/weren't enough/);
    await addSource("github", 9);
    await planner.fill(asha.id, THURSDAY);
    expect((await planner.get(asha.id))!.problem).toBeNull();
  });

  it("looks again within minutes once something missing may have been added", async () => {
    await planner.save(asha.id, plan, THURSDAY);
    await addKey();
    await addSource("github", 9);
    // Stored more exactly than JavaScript can read, which must not stop it.
    await t.db.execute(sql`update plans set next_fill_at = next_fill_at + interval '1 microsecond'`);
    expect(await planner.fillDue(new Date(THURSDAY.getTime() + 60_000))).toEqual([]);
    const later = new Date(THURSDAY.getTime() + 6 * 60_000);
    const rounds = await Promise.all([planner.fillDue(later), planner.fillDue(later)]);
    expect(rounds.flat()).toHaveLength(TEST_PLANS.draftsAhead);
    expect(await planner.get(asha.id)).toMatchObject({ problem: null, nextFillAt: new Date(later.getTime() + DAY) });
  });

  it("prepares the first review once there's something to write, and only then mentions what's missing", async () => {
    const started = new Date(Date.now() - 10 * 60_000);
    const listReviews = () => t.db.select().from(schema.reviews);
    await planner.save(asha.id, plan, started);
    expect(await listReviews()).toEqual([]);
    expect(await noticesOf()).toEqual([]);
    await addKey();
    await addSource("github", 9);
    await planner.fill(asha.id, new Date());
    expect(await listReviews()).toHaveLength(1);
    await t.db.update(schema.reviews).set({ status: "ready", readyAt: new Date() });
    await planner.fill(asha.id, new Date());
    expect(await listReviews()).toHaveLength(1);

    await t.db.delete(schema.posts);
    await t.db.delete(schema.items);
    const later = new Date(started.getTime() + 2 * HOUR);
    await planner.fill(asha.id, later);
    await planner.fill(asha.id, new Date(later.getTime() + HOUR));
    expect((await noticesOf()).map(({ title }) => title)).toEqual(["Your plan needs more to post"]);
  });

  it("refuses more than a review can hold, and bad values", async () => {
    const put = (changes: object) => as(asha)("PUT", "/api/plan", { ...plan, ...changes });
    expect((await put({ weekdays: [0, 1, 2, 3, 4, 5, 6] })).json().message).toBe("That's 7 posts a week. A plan can have up to 6.");
    expect((await put({ days: 61 })).status).toBe(400);
    expect((await put({ mix: { github: 0, internet: 0 } })).json().message).toMatch(/at least one kind/);
    expect((await put({ weekdays: [] })).status).toBe(400);
    expect((await put({ timeZone: "Moon/Base" })).status).toBe(400);
    expect((await as(asha)("GET", "/api/plan")).json().plan).toBeNull();
  });

  it("keeps the start when changed, and a double day counts once", async () => {
    await addKey();
    await addSource("github", 20);
    expect((await as(asha)("PUT", "/api/plan", { ...plan, weekdays: [1, 1, 3] })).status).toBe(200);
    expect(t.queued.length).toBeGreaterThan(0);
    const before = (await planner.get(asha.id))!;
    const changed = (await as(asha)("PUT", "/api/plan", { ...plan, days: null, timeZone: "Asia/Kolkata" })).json();
    expect(changed).toMatchObject({ plan: { endsAt: null, days: null, sent: 0 }, settings: { weekdays: [1, 3, 5], timeZone: "Asia/Kolkata" } });
    expect((await planner.get(asha.id))!.startedAt).toEqual(before.startedAt);
    // 18:00 in India.
    expect((await reviews.getSettings(asha.id)).nextAt!.toISOString()).toMatch(/T12:30/);
  });

  it("keeps users apart and needs a login", async () => {
    await addKey();
    await addSource("github", 9);
    await planner.save(asha.id, plan, THURSDAY);
    expect((await as(bilal)("GET", "/api/plan")).json().plan).toBeNull();
    expect((await as(bilal)("GET", "/api/plan/calendar?month=2026-12")).json().entries).toEqual([]);
    expect((await as(bilal)("DELETE", "/api/plan")).status).toBe(204);
    expect(await planner.get(asha.id)).not.toBeNull();
    for (const [method, url] of [["GET", "/api/plan"], ["PUT", "/api/plan"], ["DELETE", "/api/plan"], ["GET", "/api/plan/calendar?month=2026-12"]] as const) {
      expect((await t.call(method, url, method === "PUT" ? { body: plan } : {})).status).toBe(401);
    }
  });
});

describe("stopping and ending", () => {
  it("switches off the review it switched on, and leaves one the user had alone", async () => {
    await planner.save(asha.id, plan, THURSDAY);
    expect(await planner.stop(asha.id)).toBe(true);
    expect(await planner.stop(asha.id)).toBe(false);
    expect((await reviews.getSettings(asha.id)).enabled).toBe(false);

    await reviews.saveSettings(asha.id, { enabled: true, weekday: 2, time: "08:00", posts: 2, email: true, timeZone: "UTC" });
    await planner.save(asha.id, plan, THURSDAY);
    await planner.stop(asha.id);
    expect(await reviews.getSettings(asha.id)).toMatchObject({ enabled: true, weekday: 2, posts: 2 });
  });

  it("ends by itself and tells the user once", async () => {
    await planner.save(asha.id, { ...plan, days: 2 }, THURSDAY);
    await planner.endDue(new Date(THURSDAY.getTime() + DAY));
    expect(await planner.get(asha.id)).not.toBeNull();
    const after = new Date(THURSDAY.getTime() + 2 * DAY);
    await Promise.all([planner.endDue(after), planner.endDue(after)]);
    expect(await planner.get(asha.id)).toBeNull();
    expect((await noticesOf()).filter(({ key }) => key.startsWith("ended:"))).toHaveLength(1);
  });
});

describe("the calendar", () => {
  it("shows planned, waiting, draft and empty times in order", async () => {
    await addAccount();
    await planner.save(asha.id, plan, THURSDAY);
    const add = (values: object) =>
      t.db.insert(schema.posts).values({ userId: asha.id, autoPicked: true, writing: "ready", hook: "Hello", body: "Text", card, ...values }).returning();
    const [draft] = await add({ hook: "Draft" });
    const [waiting] = await add({ hook: "Waiting", status: "awaiting_approval" });
    await add({ hook: "Failed", writing: "failed" });
    const [approved] = await add({ hook: "Approved", status: "awaiting_approval" });
    await t.db.transaction(async (tx) => {
      await tx.update(schema.posts).set({ status: "approved", approvedAt: THURSDAY }).where(eq(schema.posts.id, approved!.id));
      await schedule.plan(tx, asha.id, THURSDAY);
    });
    const entries = await planner.calendar(asha.id, "2026-12", THURSDAY);
    expect(entries.map(({ at, state, post }) => `${at.toISOString().slice(0, 10)} ${state} ${post?.title ?? ""}`.trim())).toEqual([
      "2026-12-18 planned Approved", "2026-12-21 waiting Waiting", "2026-12-23 draft Draft", "2026-12-25 empty", "2026-12-28 empty",
      "2026-12-30 empty", "2027-01-01 empty", "2027-01-04 empty", "2027-01-06 empty",
    ]);
    // The plan ends on January 16, so nothing is expected after it.
    const january = await planner.calendar(asha.id, "2027-01", THURSDAY);
    expect(january.at(-1)!.at.toISOString()).toBe("2027-01-15T09:00:00.000Z");
    expect([draft, waiting].every(Boolean)).toBe(true);
  });

  it("only accepts a real month", async () => {
    for (const month of ["2026-13", "x", ""]) expect((await as(asha)("GET", `/api/plan/calendar?month=${month}`)).status).toBe(400);
  });
});

describe("reminders", () => {
  async function waitingPost() {
    await planner.save(asha.id, plan, THURSDAY);
    await t.db.insert(schema.posts).values({ userId: asha.id, autoPicked: true, writing: "ready", status: "awaiting_approval", hook: "Hi", body: "Text", card });
    await t.db.delete(schema.reviews);
    await t.db.delete(schema.notices);
  }
  const reminders = async () => (await noticesOf()).filter(({ key }) => key.startsWith("remind:"));

  it("reminds once before a time that has nothing approved", async () => {
    await waitingPost();
    await planner.remindDue(THURSDAY); // 21 hours before
    expect(await reminders()).toHaveLength(0);
    const evening = new Date("2026-12-17T18:30:00Z");
    await planner.remindDue(evening);
    await planner.remindDue(new Date(evening.getTime() + HOUR));
    const [reminder, ...more] = await reminders();
    expect(more).toEqual([]);
    expect(reminder!.text).toBe("1 post is waiting. Without your approval, nothing goes out on Fri 18 Dec, 09:00.");
  });

  it("stays quiet right after a review, when paused, when switched off, or when the time is taken", async () => {
    await waitingPost();
    const evening = new Date("2026-12-17T18:30:00Z");
    await t.db.insert(schema.reviews).values({ userId: asha.id, status: "ready", readyAt: new Date(evening.getTime() - HOUR) });
    await planner.remindDue(evening);
    await t.db.delete(schema.reviews);
    await t.db.update(schema.postingSettings).set({ paused: true });
    await planner.remindDue(evening);
    await t.db.update(schema.postingSettings).set({ paused: false });
    await t.db.update(schema.plans).set({ remind: false });
    await planner.remindDue(evening);
    await t.db.update(schema.plans).set({ remind: true });
    await t.db.insert(schema.posts).values({ userId: asha.id, autoPicked: true, writing: "ready", status: "approved", publishAt: new Date("2026-12-18T09:00:00Z"), hook: "Hi", body: "Text", card });
    await planner.remindDue(evening);
    expect(await reminders()).toHaveLength(0);
  });
});

describe("alerts", () => {
  async function failedTarget(values: object = {}) {
    const account = await addAccount();
    const [post] = await t.db.insert(schema.posts).values({ userId: asha.id, autoPicked: false, writing: "ready", status: "approved", publishAt: THURSDAY, hook: "Hi", body: "Text", card }).returning();
    const base = { userId: asha.id, postId: post!.id, accountId: account.id, accountName: "Asha K", status: "failed" as const, dueAt: THURSDAY, nextTryAt: THURSDAY };
    await t.db.insert(schema.postTargets).values([
      { ...base, platform: "linkedin", accountExternalId: "li1", error: "Connect this account again.", ...values },
      { ...base, platform: "facebook", accountExternalId: "fb1", accountName: "Shop", error: "The photo was refused.", ...values },
    ]);
  }

  it("sends one message for everything that failed together, and again after another try", async () => {
    await failedTarget();
    await Promise.all([planner.alertFailed(), planner.alertFailed()]);
    const [alert, ...more] = await noticesOf();
    expect(more).toEqual([]);
    expect(alert!.text).toContain("- LinkedIn (Asha K): Connect this account again.");
    expect(alert!.text).toContain("(Shop): The photo was refused.");
    // "Try again" clears the mark, so a second failure is reported too.
    await t.db.update(schema.postTargets).set({ alertedAt: null }).where(eq(schema.postTargets.platform, "linkedin"));
    await planner.alertFailed(new Date(Date.now() + HOUR));
    expect(await noticesOf()).toHaveLength(2);
  });

  it("reports drafts that couldn't be written, once the whole batch is done", async () => {
    await planner.save(asha.id, plan, THURSDAY);
    await t.db.execute(sql`truncate notices cascade`);
    const add = (writing: "writing" | "failed") =>
      t.db.insert(schema.posts).values({ userId: asha.id, autoPicked: true, writing, error: writing === "failed" ? "Your AI key has no credit left." : null });
    await add("failed");
    await add("failed");
    await add("writing");
    await planner.alertUnwritten();
    expect(await noticesOf()).toHaveLength(0);
    await t.db.delete(schema.posts).where(eq(schema.posts.writing, "writing"));
    await planner.alertUnwritten();
    await planner.alertUnwritten();
    expect((await noticesOf()).map(({ text }) => text)).toEqual(["2 drafts for your plan failed. Your AI key has no credit left. We try again every day."]);
  });

  it("warns a week before a LinkedIn connection runs out, once, and again after connecting again", async () => {
    const connection = (provider: string, expiresAt: Date) =>
      t.db.insert(schema.connections).values({
        id: randomUUID(), userId: asha.id, type: "platform", provider, label: "Asha K", encryptedSecret: "x", secretHint: "", expiresAt,
      }).returning();
    const [linkedin] = await connection("linkedin", new Date(THURSDAY.getTime() + 10 * DAY));
    // Google renews by itself, so its short-lived access is no news.
    await connection("google", new Date(THURSDAY.getTime() + HOUR));
    await planner.alertExpiring(THURSDAY);
    expect(await noticesOf()).toHaveLength(0);
    const weekBefore = new Date(THURSDAY.getTime() + 4 * DAY);
    await planner.alertExpiring(weekBefore);
    await planner.alertExpiring(new Date(weekBefore.getTime() + HOUR));
    const [notice, ...more] = await noticesOf();
    expect(more).toEqual([]);
    expect(notice).toMatchObject({ title: "Connect LinkedIn again soon", path: "/settings/accounts" });
    expect(notice!.text).toContain("LinkedIn (Asha K) stops working on Sun 27 Dec, 12:00.");
    await t.db.update(schema.connections).set({ expiresAt: new Date(THURSDAY.getTime() + 60 * DAY) }).where(eq(schema.connections.id, linkedin!.id));
    await planner.alertExpiring(new Date(THURSDAY.getTime() + 54 * DAY));
    expect(await noticesOf()).toHaveLength(2);
  });

  it("tries failed drafts again with fresh items the next day", async () => {
    await addKey();
    await addSource("github", 9);
    await planner.save(asha.id, plan, THURSDAY);
    await t.db.update(schema.posts).set({ writing: "failed", error: "No credit." });
    const work = await planner.fillDue(new Date(THURSDAY.getTime() + DAY));
    expect(work).toHaveLength(TEST_PLANS.draftsAhead);
    expect((await all()).every(({ writing }) => writing === "writing")).toBe(true);
    // A broken key isn't called again until tomorrow.
    expect((await planner.get(asha.id))!.nextFillAt).toEqual(new Date(THURSDAY.getTime() + 2 * DAY));
    // Only one worker tops up.
    expect(await planner.fillDue(new Date(THURSDAY.getTime() + DAY))).toEqual([]);
  });
});

describe("sending", () => {
  const notice = { key: "a", title: "Title", text: "Text", path: "/plan" };
  const add = () => t.db.insert(schema.notices).values({ ...notice, userId: asha.id, nextTryAt: THURSDAY });

  it("repeats only the way that failed, and gives up in the end", async () => {
    await add();
    const told: string[] = [];
    let mailWorks = false;
    const sender = createNoticeSender({
      db: t.db, appUrl: "http://localhost:3000", tries: 3,
      mailer: { send: async (message) => { if (!mailWorks) throw new Error("Mail is down"); t.emails.push(message); } },
      bot: { tell: async (_, text) => void told.push(text) },
    });
    await sender.sendDue(THURSDAY);
    await sender.sendDue(THURSDAY); // Not yet
    mailWorks = true;
    await sender.sendDue(new Date(THURSDAY.getTime() + HOUR));
    await sender.sendDue(new Date(THURSDAY.getTime() + 2 * HOUR));
    expect(told).toEqual(["Title\n\nText\n\nhttp://localhost:3000/plan"]);
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]).toMatchObject({ to: "asha@example.com", subject: "Title" });

    mailWorks = false;
    await t.db.update(schema.notices).set({ waiting: ["email"], nextTryAt: THURSDAY, failures: 0 });
    for (let day = 0; day < 5; day++) await sender.sendDue(new Date(THURSDAY.getTime() + day * DAY));
    expect((await noticesOf())[0]).toMatchObject({ failures: 3, waiting: [] });
  });

  it("sends once with two workers, and no email to someone who switched it off", async () => {
    await add();
    const sender = createNoticeSender({ db: t.db, appUrl: "x", tries: 3, bot: null, mailer: { send: async (message) => void t.emails.push(message) } });
    await Promise.all([sender.sendDue(THURSDAY), sender.sendDue(THURSDAY)]);
    expect(t.emails).toHaveLength(1);
    await reviews.saveSettings(asha.id, { enabled: false, weekday: 0, time: "18:00", posts: 3, email: false, timeZone: "UTC" });
    await t.db.insert(schema.notices).values({ ...notice, key: "b", userId: asha.id, nextTryAt: THURSDAY });
    await sender.sendDue(THURSDAY);
    expect(t.emails).toHaveLength(1);
  });
});

describe("a whole plan", () => {
  it("fills and posts for 30 days with only a weekly approval", async () => {
    await addKey();
    await addAccount();
    await addSource("github", 40);
    await addSource("feed", 40);
    let now = THURSDAY;
    await planner.save(asha.id, plan, now);
    const went: string[] = [];
    for (; now < new Date(THURSDAY.getTime() + 31 * DAY); now = new Date(now.getTime() + HOUR)) {
      await planner.endDue(now);
      await planner.fillDue(now);
      await reviews.startDue(now);
      await writeAll();
      await reviews.finishReady(now);
      await schedule.openDue(now);
      const sent = await t.db.update(schema.postTargets).set({ status: "published", publishedAt: now }).where(eq(schema.postTargets.status, "scheduled")).returning();
      went.push(...sent.map(({ dueAt }) => dueAt.toISOString()));
      // The user approves everything once a week, an hour after it was prepared, and right after starting.
      if ((now.getUTCDay() === 0 && now.getUTCHours() === 19) || now.getTime() === THURSDAY.getTime() + HOUR) {
        const waiting = await posts.listWaiting(asha.id);
        await t.db.transaction(async (tx) => {
          for (const { id } of waiting) await tx.update(schema.posts).set({ status: "approved", approvedAt: now }).where(eq(schema.posts.id, id));
          await schedule.plan(tx, asha.id, now);
        });
      }
    }
    // Every Monday, Wednesday and Friday, and nothing twice.
    expect(went).toEqual([
      "2026-12-18", "2026-12-21", "2026-12-23", "2026-12-25", "2026-12-28", "2026-12-30", "2027-01-01", "2027-01-04", "2027-01-06",
      "2027-01-08", "2027-01-11", "2027-01-13", "2027-01-15",
    ].map((day) => `${day}T09:00:00.000Z`));
    expect(await planner.get(asha.id)).toBeNull();
    expect((await noticesOf()).find(({ key }) => key.startsWith("ended:"))!.text).toMatch(/^13 posts went out/);
    expect((await noticesOf()).filter(({ key }) => key.startsWith("remind:") || key.startsWith("short:"))).toEqual([]);
    const published = await t.db.select().from(schema.posts).where(and(eq(schema.posts.userId, asha.id), eq(schema.posts.status, "approved")));
    expect(published).toHaveLength(13);
  }, 60_000);

  it("runs from the queue", async () => {
    await addKey();
    await addSource("github", 9);
    await planner.save(asha.id, plan);
    await t.db.execute(sql`truncate posts cascade`);
    await t.db.update(schema.plans).set({ nextFillAt: new Date(0) });
    const queued: object[] = [];
    const jobs = await startPlanJobs({
      planner, redisUrl: process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6380", name: `test-plans-${randomUUID()}`,
      notices: createNoticeSender({ db: t.db, appUrl: "x", tries: 3, bot: null, mailer: { send: async () => {} } }),
      queueDrafts: async (work) => void queued.push(...work),
    });
    await expect.poll(() => queued.length, { timeout: 5000 }).toBe(TEST_PLANS.draftsAhead);
    await jobs.stop();
  });
});
