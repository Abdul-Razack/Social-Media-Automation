import { setTimeout as wait } from "node:timers/promises";

export const MAX_MESSAGE_LENGTH = 4096;

export interface Button {
  text: string;
  /** Comes back when the button is pressed. Telegram allows 64 bytes. */
  data: string;
}

export interface Message {
  message_id: number;
  chat: { id: number; type: string };
  from?: { id: number; first_name?: string; username?: string };
  text?: string;
  reply_to_message?: { message_id: number };
}

export interface Update {
  update_id: number;
  message?: Message;
  callback_query?: {
    id: string;
    from: { id: number };
    /** Old messages can be missing. */
    message?: { message_id: number; chat: { id: number; type: string } };
    data?: string;
  };
}

/** Never contains the address we called, because the bot's token is part of it. */
export class TelegramError extends Error {
  override name = "TelegramError";
  constructor(readonly code: number, description: string) {
    super(`Telegram answered ${code}: ${description}`);
  }
  /** The user blocked the bot or deleted their account. */
  get isGone() {
    return this.code === 403;
  }
}

export interface TelegramSettings {
  token: string;
  apiUrl: string;
  timeoutMs?: number;
}

interface Reply<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

type Keyboard = Button[][];
const inline = (buttons: Keyboard) => ({
  inline_keyboard: buttons.map((row) => row.map(({ text, data }) => ({ text, callback_data: data }))),
});

const MAX_WAIT_SECONDS = 60;
const TRIES = 3;

export function createTelegram({ token, apiUrl, timeoutMs = 20_000 }: TelegramSettings) {
  async function call<T>(method: string, params: object | FormData, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const timeout = AbortSignal.timeout(options.timeoutMs ?? timeoutMs);
      let reply: Reply<T> | null;
      let status = 0;
      try {
        const response = await fetch(`${apiUrl}/bot${token}/${method}`, {
          method: "POST",
          ...(params instanceof FormData
            ? { body: params }
            : { headers: { "content-type": "application/json" }, body: JSON.stringify(params) }),
          signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
          redirect: "error",
        });
        status = response.status;
        reply = (await response.json().catch(() => null)) as Reply<T> | null;
      } catch {
        throw new TelegramError(0, "no answer");
      }
      if (reply?.ok) return reply.result as T;
      const pause = reply?.parameters?.retry_after;
      if (pause !== undefined && pause <= MAX_WAIT_SECONDS && attempt < TRIES) {
        await wait(pause * 1000, undefined, { signal: options.signal });
        continue;
      }
      throw new TelegramError(reply?.error_code ?? status, reply?.description ?? "unknown problem");
    }
  }

  return {
    getMe: () => call<{ id: number; username: string }>("getMe", {}),

    /** Waits up to `waitSeconds` for something to happen. */
    getUpdates: (offset: number | undefined, waitSeconds: number, signal?: AbortSignal) =>
      call<Update[]>(
        "getUpdates",
        { offset, timeout: waitSeconds, allowed_updates: ["message", "callback_query"] },
        { signal, timeoutMs: (waitSeconds + 10) * 1000 },
      ),

    /** Sent as plain text, so nothing in a post can act as formatting. */
    sendMessage: (chatId: string, text: string, extra: { buttons?: Keyboard; askFor?: string } = {}) =>
      call<Message>("sendMessage", {
        chat_id: chatId,
        text: text.slice(0, MAX_MESSAGE_LENGTH),
        link_preview_options: { is_disabled: true },
        ...(extra.buttons && { reply_markup: inline(extra.buttons) }),
        ...(extra.askFor && {
          reply_markup: { force_reply: true, input_field_placeholder: extra.askFor.slice(0, 64) },
        }),
      }),

    sendPhoto(chatId: string, jpeg: Buffer) {
      const form = new FormData();
      form.set("chat_id", chatId);
      form.set("photo", new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }), "card.jpg");
      return call<Message>("sendPhoto", form);
    },

    async setButtons(chatId: string, messageId: number, buttons: Keyboard) {
      await call("editMessageReplyMarkup", {
        chat_id: chatId, message_id: messageId, reply_markup: inline(buttons),
      }).catch((error) => {
        // The buttons already look like this, or the message was deleted.
        if (!(error instanceof TelegramError) || error.code !== 400) throw error;
      });
    },

    /** Stops the spinner on the button, and can show a short note. */
    async answerButton(id: string, text?: string) {
      await call("answerCallbackQuery", { callback_query_id: id, text: text?.slice(0, 200) }).catch((error) => {
        // Presses made while the bot was off are too old to answer.
        if (!(error instanceof TelegramError) || error.code !== 400) throw error;
      });
    },
  };
}

export type Telegram = ReturnType<typeof createTelegram>;
