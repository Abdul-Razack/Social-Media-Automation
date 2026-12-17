import { schema } from "@social/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanUpExpired } from "../src/cleanup.ts";
import { startTestApp, type TestApp } from "./helpers.ts";

let t: TestApp;
beforeAll(async () => void (t = await startTestApp()));
afterAll(() => t.stop());

describe("accounts", () => {
  it("signs up, logs out and logs in again", async () => {
    const asha = await t.signUp("Asha");
    const me = await t.call("GET", "/api/me", { cookie: asha.cookie });
    expect(me.json().user).toMatchObject({ email: asha.email, plan: "free", timeZone: "UTC" });

    expect((await t.call("POST", "/api/auth/sign-out", { cookie: asha.cookie, body: {} })).status).toBe(200);
    expect((await t.call("GET", "/api/me", { cookie: asha.cookie })).status).toBe(401);

    const login = await t.call("POST", "/api/auth/sign-in/email", {
      body: { email: asha.email, password: asha.password },
    });
    expect((await t.call("GET", "/api/me", { cookie: login.cookie })).status).toBe(200);
  });

  it("rejects a wrong password and a short password", async () => {
    const { email } = await t.signUp("Bilal");
    const wrong = await t.call("POST", "/api/auth/sign-in/email", {
      body: { email, password: "not-the-password" },
    });
    expect(wrong.status).toBe(401);
    const short = await t.call("POST", "/api/auth/sign-up/email", {
      body: { name: "Short", email: "short@example.com", password: "short" },
    });
    expect(short.status).toBe(400);
  });

  it("doesn't let someone choose their own plan", async () => {
    const response = await t.call("POST", "/api/auth/sign-up/email", {
      body: { name: "Cam", email: "cam@example.com", password: "correct-horse-battery", plan: "pro" },
    });
    const users = await t.db.select().from(schema.users);
    expect(users.every((user) => user.plan === "free")).toBe(true);
    expect([200, 400]).toContain(response.status);
  });

  it("keeps a real time zone and replaces a made-up one", async () => {
    const zoneFor = async (name: string, timeZone: string) => {
      const response = await t.call("POST", "/api/auth/sign-up/email", {
        body: { name, email: `${name}@example.com`, password: "correct-horse-battery", timeZone },
      });
      return (await t.call("GET", "/api/me", { cookie: response.cookie })).json().user.timeZone;
    };
    expect(await zoneFor("zone1", "Asia/Dubai")).toBe("Asia/Dubai");
    expect(await zoneFor("zone2", "Mars/Olympus")).toBe("UTC");
  });

  it("stores passwords hashed", async () => {
    const { password } = await t.signUp("Dina");
    const rows = await t.db.select().from(schema.loginAccounts);
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(password);
  });

  it("resets a password, and signs out old sessions", async () => {
    const user = await t.signUp("Esra");
    const request = await t.call("POST", "/api/auth/request-password-reset", {
      body: { email: user.email, redirectTo: "/reset-password" },
    });
    expect(request.status).toBe(200);

    const email = t.emails.find((message) => message.to === user.email);
    const token = email?.text.match(/reset-password\/([^?\s]+)/)?.[1];
    expect(token).toBeTruthy();
    expect(JSON.stringify(await t.db.select().from(schema.verifications))).not.toContain(token);

    const newPassword = "a-brand-new-password";
    const reset = await t.call("POST", "/api/auth/reset-password", { body: { token, newPassword } });
    expect(reset.status).toBe(200);
    expect((await t.call("GET", "/api/me", { cookie: user.cookie })).status).toBe(401);

    const signIn = (password: string) =>
      t.call("POST", "/api/auth/sign-in/email", { body: { email: user.email, password } });
    expect((await signIn(user.password)).status).toBe(401);
    expect((await signIn(newPassword)).status).toBe(200);

    const reuse = await t.call("POST", "/api/auth/reset-password", {
      body: { token, newPassword: "yet-another-password" },
    });
    expect(reuse.status).toBe(400);
  });

  it("gives the same answer when a reset email has no account", async () => {
    const before = t.emails.length;
    const response = await t.call("POST", "/api/auth/request-password-reset", {
      body: { email: "nobody@example.com", redirectTo: "/reset-password" },
    });
    expect(response.status).toBe(200);
    expect(t.emails.length).toBe(before);
  });

  it("cleans up expired logins only", async () => {
    const { cookie } = await t.signUp("Farid");
    await cleanUpExpired(t.db);
    expect((await t.call("GET", "/api/me", { cookie })).status).toBe(200);
    await cleanUpExpired(t.db, new Date(Date.now() + 1000 * 60 * 60 * 24 * 30));
    expect((await t.call("GET", "/api/me", { cookie })).status).toBe(401);
  });
});

describe("login rate limit", () => {
  it("blocks repeated password guesses", async () => {
    const limited = await startTestApp({ rateLimit: true });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 8; i++) {
        const response = await limited.call("POST", "/api/auth/sign-in/email", {
          body: { email: "victim@example.com", password: `guess-number-${i}` },
        });
        statuses.push(response.status);
      }
      expect(statuses).toContain(429);
    } finally {
      await limited.stop();
    }
  });
});
