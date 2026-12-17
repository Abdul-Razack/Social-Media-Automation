import { eq, schema } from "@social/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createConnectionStore } from "../src/connections.ts";
import { startTestApp, type TestApp } from "./helpers.ts";

const SECRET = "AIzaSy-test-only-key-9876";
const body = { provider: "gemini", label: "My Gemini key", secret: SECRET };

let t: TestApp;
let asha: { cookie: string; email: string };
let bilal: { cookie: string; email: string };

beforeAll(async () => {
  t = await startTestApp();
  asha = await t.signUp("Asha");
  bilal = await t.signUp("Bilal");
});
afterAll(() => t.stop());

const list = async (cookie: string) =>
  (await t.call("GET", "/api/connections", { cookie })).json().connections;

describe("connections", () => {
  it("needs a login", async () => {
    expect((await t.call("GET", "/api/connections")).status).toBe(401);
    expect((await t.call("POST", "/api/connections", { body })).status).toBe(401);
  });

  it("saves a key encrypted and only ever shows the last 4 characters", async () => {
    const created = await t.call("POST", "/api/connections", { cookie: asha.cookie, body });
    expect(created.status).toBe(201);
    expect(created.json().connection).toMatchObject({ secretHint: "9876", status: "untested" });

    const listed = await t.call("GET", "/api/connections", { cookie: asha.cookie });
    for (const text of [created.text, listed.text]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("encryptedSecret");
    }

    const id = created.json().connection.id;
    const [row] = await t.db.select().from(schema.connections).where(eq(schema.connections.id, id));
    expect(JSON.stringify(row)).not.toContain(SECRET);

    const store = createConnectionStore(t.db, t.vault);
    expect(await store.revealSecret(row!.userId, id)).toBe(SECRET);
  });

  it("keeps each user's connections separate", async () => {
    const [connection] = await list(asha.cookie);
    expect(await list(bilal.cookie)).toEqual([]);

    const attack = await t.call("DELETE", `/api/connections/${connection.id}`, { cookie: bilal.cookie });
    expect(attack.status).toBe(404);
    expect(await list(asha.cookie)).toHaveLength(1);

    const me = await t.call("GET", "/api/me", { cookie: bilal.cookie });
    const store = createConnectionStore(t.db, t.vault);
    expect(await store.revealSecret(me.json().user.id, connection.id)).toBeNull();
  });

  it("ignores an owner sent in the request", async () => {
    const ashaId = (await t.call("GET", "/api/me", { cookie: asha.cookie })).json().user.id;
    await t.call("POST", "/api/connections", {
      cookie: bilal.cookie,
      body: { ...body, label: "Planted", userId: ashaId },
    });
    expect((await list(asha.cookie)).map((c: { label: string }) => c.label)).not.toContain("Planted");
  });

  it("refuses changes sent from another website", async () => {
    for (const origin of ["https://evil.example", null]) {
      const response = await t.call("POST", "/api/connections", { cookie: asha.cookie, body, origin });
      expect(response.status).toBe(403);
    }
  });

  it("explains bad input without repeating the key", async () => {
    const response = await t.call("POST", "/api/connections", {
      cookie: asha.cookie,
      body: { ...body, secret: "short key" },
    });
    expect(response.status).toBe(400);
    expect(response.text).not.toContain("short key");
    const unknown = await t.call("POST", "/api/connections", {
      cookie: asha.cookie,
      body: { ...body, provider: "unknown" },
    });
    expect(unknown.status).toBe(400);
  });

  it("deletes a connection", async () => {
    const [connection] = await list(asha.cookie);
    const url = `/api/connections/${connection.id}`;
    expect((await t.call("DELETE", url, { cookie: asha.cookie })).status).toBe(204);
    expect((await t.call("DELETE", url, { cookie: asha.cookie })).status).toBe(404);
    expect((await t.call("DELETE", "/api/connections/not-an-id", { cookie: asha.cookie })).status).toBe(404);
  });

  it("removes a user's connections along with the user", async () => {
    await t.call("POST", "/api/connections", { cookie: asha.cookie, body });
    await t.db.delete(schema.users).where(eq(schema.users.email, asha.email));
    const left = await t.db.select().from(schema.connections);
    expect(left.every((c) => c.label === "Planted")).toBe(true);
  });
});
