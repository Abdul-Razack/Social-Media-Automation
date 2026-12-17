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

const run = (id: "gemini" | "groq") => clients[id]!({ apiKey: KEY, system: "Be brief.", prompt: "Hi" });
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

it("never repeats what the provider said, because it can contain the key", async () => {
  fakeReply(401, { error: { message: `Incorrect API key provided: ${KEY}` } });
  const error = await run("groq").catch((e: AiError) => e);
  expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(KEY);
});

it("reports a network failure as unavailable", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed")));
  expect(await kindOf("gemini")).toBe("unavailable");
});
