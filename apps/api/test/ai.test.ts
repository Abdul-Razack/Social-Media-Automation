import { schema } from "@social/db";
import { AiError, type AiErrorKind, type AiClient } from "@social/providers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createConnectionStore } from "../src/connections.ts";
import { createWriter } from "../src/writer.ts";
import { startTestApp, type TestApp } from "./helpers.ts";

const GEMINI_KEY = "gemini-test-key-1111";
const GROQ_KEY = "groq-test-key-2222";

/** A stand-in provider. Set `fails` to make it return an error. */
function fakeProvider(name: string) {
  const fake = {
    fails: null as AiErrorKind | null,
    keys: [] as string[],
    models: [] as string[],
    client: {
      async generate({ apiKey, model }) {
        fake.keys.push(apiKey);
        fake.models.push(model);
        if (fake.fails) throw new AiError(fake.fails);
        return { text: `Written by ${name}`, inputTokens: 1, outputTokens: 1 };
      },
      async listModels({ apiKey }) {
        fake.keys.push(apiKey);
        if (fake.fails) throw new AiError(fake.fails);
        return ["model-b", "model-a"].map((id) => ({ id, name: id }));
      },
    } satisfies AiClient,
  };
  return fake;
}

let t: TestApp;
let gemini: ReturnType<typeof fakeProvider>;
let groq: ReturnType<typeof fakeProvider>;
let cookie: string;

beforeEach(async () => {
  gemini = fakeProvider("Gemini");
  groq = fakeProvider("Groq");
  t = await startTestApp({ aiClients: { gemini: gemini.client, groq: groq.client } });
  cookie = (await t.signUp("Asha")).cookie;
});
afterEach(() => t.stop());

async function add(provider: string, label: string, secret: string, as = cookie): Promise<string> {
  const response = await t.call("POST", "/api/connections", {
    cookie: as,
    body: { provider, label, secret },
  });
  expect(response.status).toBe(201);
  return response.json().connection.id;
}
const addBoth = async () => ({
  geminiId: await add("gemini", "My Gemini", GEMINI_KEY),
  groqId: await add("groq", "My Groq", GROQ_KEY),
});
const list = async (as = cookie) =>
  (await t.call("GET", "/api/connections", { cookie: as })).json().connections;
const tryIt = (as = cookie) =>
  t.call("POST", "/api/ai/try", { cookie: as, body: { topic: "Moving an ERP to Azure" } });
const test = (id: string, as = cookie) =>
  t.call("POST", `/api/connections/${id}/test`, { cookie: as, body: {} });

describe("testing a key", () => {
  it("passes for two providers, each with its own key", async () => {
    const { geminiId, groqId } = await addBoth();
    for (const id of [geminiId, groqId]) {
      const response = await test(id);
      expect(response.status).toBe(200);
      expect(response.json().connection).toMatchObject({ status: "working", problem: null });
      expect(response.text).not.toMatch(/test-key/);
    }
    expect(gemini.keys).toEqual([GEMINI_KEY]);
    expect(groq.keys).toEqual([GROQ_KEY]);
  });

  it.each<[AiErrorKind, string]>([
    ["invalid_key", "failed"],
    ["model_unavailable", "failed"],
    ["rate_limited", "working"],
    ["quota", "working"],
    ["unavailable", "untested"],
  ])("after %s, shows %s and explains it", async (kind, status) => {
    const id = await add("gemini", "My Gemini", GEMINI_KEY);
    gemini.fails = kind;
    const { connection } = (await test(id)).json();
    expect(connection.status).toBe(status);
    expect(connection.problem).toBeTruthy();
    expect(connection).not.toHaveProperty("lastError");
  });

  it("clears the problem once the key works again", async () => {
    const id = await add("gemini", "My Gemini", GEMINI_KEY);
    gemini.fails = "invalid_key";
    await test(id);
    gemini.fails = null;
    expect((await test(id)).json().connection).toMatchObject({ status: "working", problem: null });
  });

  it("doesn't let one user test or reorder another user's key", async () => {
    const { geminiId, groqId } = await addBoth();
    const bilal = (await t.signUp("Bilal")).cookie;
    expect((await test(geminiId, bilal)).status).toBe(404);
    const move = await t.call("POST", `/api/connections/${groqId}/use-first`, { cookie: bilal, body: {} });
    expect(move.status).toBe(404);
    expect(gemini.keys).toEqual([]);
    expect((await list()).map((c: { id: string }) => c.id)).toEqual([geminiId, groqId]);
  });
});

describe("choosing a model", () => {
  const models = (id: string, as = cookie) => t.call("GET", `/api/connections/${id}/models`, { cookie: as });
  const choose = (id: string, model: unknown, as = cookie) =>
    t.call("PATCH", `/api/connections/${id}`, { cookie: as, body: { model } });

  it("lists what the key offers, saves the choice and writes with it", async () => {
    const id = await add("gemini", "My Gemini", GEMINI_KEY);
    await test(id);
    const listed = (await models(id)).json();
    expect(listed.models.map((m: { id: string }) => m.id)).toEqual(["model-a", "model-b"]);
    // Starts with the provider's suggested model.
    expect(gemini.models).toEqual([listed.current]);

    const chosen = await choose(id, "model-b");
    expect(chosen.json().connection).toMatchObject({ model: "model-b", status: "untested" });
    expect((await tryIt()).json().model).toBe("model-b");
    expect(gemini.models.at(-1)).toBe("model-b");
  });

  it("refuses a model the provider doesn't list", async () => {
    const id = await add("gemini", "My Gemini", GEMINI_KEY);
    for (const model of ["../../other", "made-up", "", 5]) expect((await choose(id, model)).status).toBe(400);
  });

  it("explains it when the list can't be read", async () => {
    const id = await add("gemini", "My Gemini", GEMINI_KEY);
    gemini.fails = "invalid_key";
    const response = await models(id);
    expect(response.status).toBe(502);
    expect(response.json().message).toMatch(/doesn't accept this key/);
  });

  it("doesn't let one user see or change another user's model", async () => {
    const id = await add("gemini", "My Gemini", GEMINI_KEY);
    const bilal = (await t.signUp("Bilal")).cookie;
    expect((await models(id, bilal)).status).toBe(404);
    expect((await choose(id, "model-a", bilal)).status).toBe(404);
    expect(gemini.keys).toEqual([]);
  });
});

describe("writing with a backup", () => {
  it("uses the first key when it works", async () => {
    await addBoth();
    expect((await tryIt()).json()).toMatchObject({ text: "Written by Gemini", label: "My Gemini", skipped: [] });
    expect(groq.keys).toEqual([]);
  });

  it.each<AiErrorKind>(["invalid_key", "rate_limited", "quota", "unavailable", "blocked", "model_unavailable"])(
    "moves to the second key after %s",
    async (kind) => {
      await addBoth();
      gemini.fails = kind;
      const result = (await tryIt()).json();
      expect(result).toMatchObject({ text: "Written by Groq", label: "My Groq" });
      expect(result.skipped).toHaveLength(1);
      expect(result.skipped[0].label).toBe("My Gemini");
    },
  );

  it("follows the order the user chose", async () => {
    const { geminiId, groqId } = await addBoth();
    const moved = await t.call("POST", `/api/connections/${groqId}/use-first`, { cookie, body: {} });
    expect(moved.json().connections.map((c: { id: string }) => c.id)).toEqual([groqId, geminiId]);
    expect((await tryIt()).json().label).toBe("My Groq");
  });

  it("keeps working after the first key is deleted", async () => {
    const { geminiId } = await addBoth();
    await t.call("DELETE", `/api/connections/${geminiId}`, { cookie });
    expect((await tryIt()).json().label).toBe("My Groq");
    await add("gemini", "New Gemini", GEMINI_KEY);
    expect((await list()).map((c: { label: string }) => c.label)).toEqual(["My Groq", "New Gemini"]);
  });

  it("explains every failure when no key works", async () => {
    await addBoth();
    gemini.fails = "invalid_key";
    groq.fails = "quota";
    const response = await tryIt();
    expect(response.status).toBe(502);
    expect(response.json().message).toMatch(/My Gemini: .+ My Groq: .+/);
    expect(response.text).not.toMatch(/test-key/);
  });

  it("asks for a key when there is none, and never borrows someone else's", async () => {
    await addBoth();
    const bilal = (await t.signUp("Bilal")).cookie;
    const response = await tryIt(bilal);
    expect(response.status).toBe(409);
    expect([...gemini.keys, ...groq.keys]).toEqual([]);
  });

  it("gives every key a place in the order, even when added at the same moment", async () => {
    await Promise.all(["A", "B", "C", "D"].map((label) => add("groq", label, GROQ_KEY)));
    const positions = (await t.db.select().from(schema.aiRoutes)).map((route) => route.position);
    expect(positions.sort()).toEqual([0, 1, 2, 3]);
  });

  it("retries a short outage in background work before moving on", async () => {
    await addBoth();
    const userId = (await t.call("GET", "/api/me", { cookie })).json().user.id;
    let calls = 0;
    const writer = createWriter({
      store: createConnectionStore(t.db, t.vault),
      clients: {
        gemini: {
          ...gemini.client,
          generate: async () => {
            if (++calls === 1) throw new AiError("unavailable");
            return { text: "Second try", inputTokens: 1, outputTokens: 1 };
          },
        },
        groq: groq.client,
      },
    });
    const result = await writer.write(userId, { prompt: "Hi" }, { retryDelayMs: 1 });
    expect(result).toMatchObject({ text: "Second try", skipped: [] });
  });

  it.each<AiErrorKind>(["quota", "rate_limited", "unavailable"])(
    "writes with the same key's fast model when the chosen one answers %s",
    async (kind) => {
      await addBoth();
      const userId = (await t.call("GET", "/api/me", { cookie })).json().user.id;
      const models: string[] = [];
      const writer = createWriter({
        store: createConnectionStore(t.db, t.vault),
        clients: {
          gemini: {
            ...gemini.client,
            generate: async ({ model }) => {
              models.push(model);
              if (model === "gemini-4-hydrogen") throw new AiError(kind);
              return { text: "Fast", inputTokens: 1, outputTokens: 1 };
            },
          },
          groq: groq.client,
        },
      });
      const result = await writer.write(userId, { prompt: "Hi" }, { retryDelayMs: 1 });
      expect(result).toMatchObject({ text: "Fast", label: "My Gemini", model: "gemini-flash-lite-latest", skipped: [] });
      // Straight to the fast model: another try on a busy one only loses time.
      expect(models).toEqual(["gemini-4-hydrogen", "gemini-flash-lite-latest"]);
      expect(groq.keys).toEqual([]);
      expect((await list())[0]).toMatchObject({ status: "working", model: "gemini-4-hydrogen" });
    },
  );

  it("starts with the fast model for a small job, and falls back to the chosen one when it's busy", async () => {
    await addBoth();
    const userId = (await t.call("GET", "/api/me", { cookie })).json().user.id;
    const models: string[] = [];
    let fastBusy = false;
    const writer = createWriter({
      store: createConnectionStore(t.db, t.vault),
      clients: {
        gemini: {
          ...gemini.client,
          generate: async ({ model }) => {
            models.push(model);
            if (fastBusy && model === "gemini-flash-lite-latest") throw new AiError("rate_limited");
            return { text: model, inputTokens: 1, outputTokens: 1 };
          },
        },
        groq: groq.client,
      },
    });
    expect((await writer.write(userId, { prompt: "Hi" }, { fast: true })).model).toBe("gemini-flash-lite-latest");
    fastBusy = true;
    expect((await writer.write(userId, { prompt: "Hi" }, { fast: true })).model).toBe("gemini-4-hydrogen");
    expect(models).toEqual(["gemini-flash-lite-latest", "gemini-flash-lite-latest", "gemini-4-hydrogen"]);
    expect(groq.keys).toEqual([]);
  });

  it("doesn't try the fast model for a key that's refused", async () => {
    await addBoth();
    gemini.fails = "invalid_key";
    expect((await tryIt()).json().label).toBe("My Groq");
    expect(gemini.models).toEqual(["gemini-4-hydrogen"]);
  });

  it("moves on when a provider hangs", async () => {
    await addBoth();
    const userId = (await t.call("GET", "/api/me", { cookie })).json().user.id;
    const writer = createWriter({
      store: createConnectionStore(t.db, t.vault),
      clients: {
        gemini: {
          ...gemini.client,
          generate: ({ signal }) =>
            new Promise((_, reject) => {
              signal?.addEventListener("abort", () => reject(new AiError("unavailable")));
            }),
        },
        groq: groq.client,
      },
    });
    const result = await writer.write(userId, { prompt: "Hi" }, { attemptTimeoutMs: 30, retries: 0 });
    expect(result.label).toBe("My Groq");
  });
});

it("limits how often one user can call providers, without blocking others", async () => {
  const limited = await startTestApp({ rateLimit: true, aiClients: { gemini: gemini.client } });
  try {
    const statuses = async (name: string, count: number) => {
      const { cookie } = await limited.signUp(name);
      const results: number[] = [];
      for (let i = 0; i < count; i++) {
        const response = await limited.call("POST", "/api/ai/try", { cookie, body: { topic: "Azure" } });
        results.push(response.status);
      }
      return results;
    };
    expect((await statuses("Busy", 12)).filter((status) => status === 429)).toHaveLength(2);
    expect(await statuses("Calm", 1)).toEqual([409]);
  } finally {
    await limited.stop();
  }
});
