import { afterEach, describe, expect, it, vi } from "vitest";
import { AiError, createAiClients, type AiErrorKind } from "../src/index.ts";

const KEY = "test-key-123456";
const clients = createAiClients();

function fakeReply(status: number, body: unknown) {
  const fake = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fake);
  return fake;
}
afterEach(() => vi.unstubAllGlobals());

const run = (id: "gemini" | "groq") => clients[id]!.generate({ apiKey: KEY, model: "some/model", system: "Be brief.", prompt: "Hi" });
const kindOf = (id: "gemini" | "groq") =>
  run(id).then(
    () => "success",
    (error: AiError) => error.kind,
  );

describe("gemini", () => {
  const ok = {
    candidates: [
      { content: { parts: [{ text: "thinking", thought: true }, { text: "Hello " }, { text: "there" }] }, finishReason: "STOP" },
    ],
    usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, thoughtsTokenCount: 10 },
  };

  it("sends the key in a header, never in the address, and leaves out thinking", async () => {
    const fake = fakeReply(200, ok);
    expect(await run("gemini")).toEqual({ text: "Hello there", inputTokens: 5, outputTokens: 12 });
    const [url, init] = fake.mock.calls[0]!;
    expect(url).not.toContain(KEY);
    expect(init.body).not.toContain(KEY);
    expect(new Headers(init.headers).get("x-goog-api-key")).toBe(KEY);
    expect(init.redirect).toBe("error");
  });

  it.each<[AiErrorKind, number, unknown]>([
    ["invalid_key", 400, { error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }],
    ["no_access", 400, { error: { status: "FAILED_PRECONDITION" } }],
    ["bad_request", 400, { error: { status: "INVALID_ARGUMENT" } }],
    ["quota", 402, {}],
    ["no_access", 403, {}],
    ["model_unavailable", 404, {}],
    ["rate_limited", 429, { error: { details: [{ violations: [{ quotaId: "RequestsPerMinute" }] }] } }],
    ["quota", 429, { error: { details: [{ violations: [{ quotaId: "RequestsPerDayPerProject" }] }] } }],
    ["unavailable", 503, {}],
    ["blocked", 200, { promptFeedback: { blockReason: "SAFETY" } }],
    ["blocked", 200, { candidates: [{ finishReason: "RECITATION" }] }],
    ["incomplete", 200, { candidates: [{ content: { parts: [{ text: "Half a" }] }, finishReason: "MAX_TOKENS" }] }],
    ["incomplete", 200, {}],
  ])("reports %s for HTTP %i", async (kind, status, body) => {
    fakeReply(status, body);
    expect(await kindOf("gemini")).toBe(kind);
  });
});

describe("groq", () => {
  it("returns the text and sends the key as a bearer token", async () => {
    const fake = fakeReply(200, {
      choices: [{ message: { content: " Hello " }, finish_reason: "stop" }],
      usage: { prompt_tokens: 4, completion_tokens: 3 },
    });
    expect(await run("groq")).toEqual({ text: "Hello", inputTokens: 4, outputTokens: 3 });
    expect(new Headers(fake.mock.calls[0]![1].headers).get("authorization")).toBe(`Bearer ${KEY}`);
  });

  it.each<[AiErrorKind, number, unknown]>([
    ["invalid_key", 401, { error: { code: "invalid_api_key" } }],
    ["model_unavailable", 400, { error: { code: "model_decommissioned" } }],
    ["rate_limited", 429, {}],
    ["rate_limited", 498, {}],
    ["unavailable", 500, {}],
    ["incomplete", 200, { choices: [{ message: { content: "Half" }, finish_reason: "length" }] }],
    ["incomplete", 200, { choices: [{ message: { content: null }, finish_reason: "stop" }] }],
  ])("reports %s for HTTP %i", async (kind, status, body) => {
    fakeReply(status, body);
    expect(await kindOf("groq")).toBe(kind);
  });
});

describe("any model", () => {
  const replies = (...list: [number, unknown][]) => {
    const fake = vi.fn(async (_url: string, _init: RequestInit) => {
      const [status, body] = list.shift()!;
      return new Response(JSON.stringify(body), { status });
    });
    vi.stubGlobal("fetch", fake);
    return fake;
  };
  const bodyOf = (call: [string, RequestInit]) => JSON.parse(call[1].body as string);

  it("tries again without extra settings when a model refuses them", async () => {
    const groq = replies([400, {}], [200, { choices: [{ message: { content: "<think>hm</think>\nHi" }, finish_reason: "stop" }] }]);
    expect((await run("groq")).text).toBe("Hi");
    expect(bodyOf(groq.mock.calls[0]!)).toHaveProperty("reasoning_effort");
    expect(bodyOf(groq.mock.calls[1]!)).not.toHaveProperty("reasoning_effort");

    const gemini = replies([400, {}], [200, { candidates: [{ content: { parts: [{ text: "Hi" }] }, finishReason: "STOP" }] }]);
    expect((await run("gemini")).text).toBe("Hi");
    expect(bodyOf(gemini.mock.calls[1]!).generationConfig).not.toHaveProperty("thinkingConfig");
    expect(gemini.mock.calls[0]![0]).toContain("/models/some%2Fmodel:generateContent");
  });

  it("lists Gemini models that write text, from every page", async () => {
    const fake = replies(
      [200, { models: [{ name: "models/a", displayName: "Model A", supportedGenerationMethods: ["generateContent"] }, { name: "models/embed", supportedGenerationMethods: ["embedContent"] }], nextPageToken: "next" }],
      [200, { models: [{ name: "models/b", supportedGenerationMethods: ["generateContent"] }] }],
    );
    expect(await clients.gemini!.listModels({ apiKey: KEY })).toEqual([{ id: "a", name: "Model A" }, { id: "b", name: "b" }]);
    expect(fake.mock.calls[1]![0]).toContain("pageToken=next");
    expect(fake.mock.calls[0]![0]).not.toContain(KEY);
  });

  it("lists Groq models that are switched on", async () => {
    replies([200, { data: [{ id: "x/one", active: true }, { id: "old", active: false }] }]);
    expect(await clients.groq!.listModels({ apiKey: KEY })).toEqual([{ id: "x/one", name: "x/one" }]);
  });
});

it("never repeats what the provider said, because it can contain the key", async () => {
  fakeReply(401, { error: { message: `Incorrect API key provided: ${KEY}` } });
  const error = await run("groq").catch((e: AiError) => e);
  expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(KEY);
});

it("reports a network failure as unavailable", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed")));
  expect(await kindOf("gemini")).toBe("unavailable");
});
