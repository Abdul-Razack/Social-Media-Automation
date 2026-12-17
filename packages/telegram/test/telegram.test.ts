import { afterEach, expect, it, vi } from "vitest";
import { createTelegram, TelegramError } from "../src/index.ts";

const TOKEN = "123:secret-token";
const telegram = createTelegram({ token: TOKEN, apiUrl: "https://telegram.test" });
function replies(...list: [number, unknown][]) {
  const fake = vi.fn(async (_url: string, _init: RequestInit) => {
    const [status, body] = list.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", fake);
  return fake;
}
afterEach(() => vi.unstubAllGlobals());

it("sends plain text with buttons and no link preview", async () => {
  const fake = replies([200, { ok: true, result: { message_id: 7 } }]);
  const message = await telegram.sendMessage("5", "<b>Hi</b>", { buttons: [[{ text: "Yes", data: "y" }]] });
  expect(message.message_id).toBe(7);
  const body = JSON.parse(fake.mock.calls[0]![1].body as string);
  expect(body).toEqual({
    chat_id: "5", text: "<b>Hi</b>", link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[{ text: "Yes", callback_data: "y" }]] },
  });
});

it("waits when Telegram asks it to, then tries again", async () => {
  const fake = replies([429, { ok: false, error_code: 429, parameters: { retry_after: 0 } }], [200, { ok: true, result: {} }]);
  await telegram.sendMessage("5", "Hi");
  expect(fake).toHaveBeenCalledTimes(2);
});

it("never puts the token in an error", async () => {
  vi.stubGlobal("fetch", (url: string) => Promise.reject(new TypeError(`failed ${url}`)));
  const error = await telegram.getMe().catch((e: TelegramError) => e);
  expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain("secret-token");
  expect(String((error as Error).stack)).not.toContain("secret-token");
});

it("knows when a user blocked the bot, and ignores outdated buttons", async () => {
  replies([403, { ok: false, error_code: 403, description: "Forbidden" }]);
  expect(await telegram.sendMessage("5", "Hi").catch((e: TelegramError) => e.isGone)).toBe(true);
  replies([400, { ok: false, error_code: 400, description: "message is not modified" }]);
  await telegram.setButtons("5", 1, []);
});
