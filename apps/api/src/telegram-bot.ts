import { readFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { composePost, PROBLEM_MESSAGES, type Problem } from "@social/content";
import { and, eq, gte, schema, type Db } from "@social/db";
import type { Media } from "@social/media";
import { MAX_MESSAGE_LENGTH, TelegramError, type Button, type Message, type Telegram, type Update } from "@social/telegram";
import { PostRequestError, toCard, type Decision, type PostStore, type PublicPost } from "./posts.ts";
import type { TelegramLinks } from "./telegram-links.ts";

const { telegramMessages, users } = schema;
type Post = NonNullable<Awaited<ReturnType<PostStore["find"]>>>;
type MessageKind = "post" | "long" | "edit" | "note";

const NOT_LINKED = "This chat isn't linked to an account. Open Review in the dashboard and choose Link Telegram.";
const HELP = "Use the buttons under each post.\n\n/review shows posts waiting for you\n/stop unlinks this chat";

/** Approval by Telegram. Everything goes through the same post store as the dashboard. */
export function createTelegramBot(options: {
  db: Db;
  telegram: Telegram;
  links: TelegramLinks;
  posts: PostStore;
  media: Media;
  appUrl: string;
  /** Sends the waiting posts from a job, so one long list doesn't hold up other users. */
  queueWaiting: (userId: string) => Promise<void>;
  /** Hands a rewrite to the worker. */
  queueDrafts: (posts: { id: string; userId: string }[]) => Promise<void>;
  /** Telegram asks for at most one message a second in a chat. */
  gapMs?: number;
}) {
  const { db, telegram, links, posts, gapMs = 1000 } = options;

  const buttonsFor = (post: Post): Button[][] => {
    // The version is part of the button, so an old message can't approve new text.
    const data = (action: string) => `${action}:${post.id}:${post.version.toString(36)}`;
    if (post.status === "approved") return [[{ text: "Approved. Undo", data: data("undo") }]];
    if (post.status === "skipped") return [[{ text: "Skipped. Bring it back", data: data("undo") }]];
    return [
      [{ text: "Approve", data: data("yes") }, { text: "Skip", data: data("no") }],
      [{ text: "Edit", data: data("edit") }, { text: "Rewrite", data: data("note") }],
    ];
  };

  const remember = (userId: string, message: Message, post: Post, kind: MessageKind) =>
    db.insert(telegramMessages).values({
      chatId: String(message.chat.id), messageId: message.message_id, userId, postId: post.id, kind, version: post.version,
    });

  async function sendPost(userId: string, chatId: string, post: Post) {
    if (post.card) {
      await telegram.sendPhoto(chatId, await readFile(await options.media.card(toCard(post.card))));
      await wait(gapMs);
    }
    const details = [
      post.source && `From: ${post.source.title}`,
      post.error && `The last rewrite didn't work. ${post.error}`,
      post.problems.length > 0 &&
        `Check before you approve:\n${post.problems
          .map(({ kind, found }) => `- ${[PROBLEM_MESSAGES[kind as Problem["kind"]], found].filter(Boolean).join(" ")}`)
          .join("\n")}`,
    ].filter(Boolean).join("\n\n");
    const full = `${composePost(post)}\n\n----------\n${details}`;
    if (full.length > MAX_MESSAGE_LENGTH) {
      // Nobody should approve a post they can only see part of.
      const note = `\n\nThis post is too long for Telegram. Read and approve it here: ${options.appUrl}/review`;
      const message = await telegram.sendMessage(chatId, `${full.slice(0, MAX_MESSAGE_LENGTH - note.length - 1)}…${note}`);
      await remember(userId, message, post, "long");
    } else {
      await remember(userId, await telegram.sendMessage(chatId, full, { buttons: buttonsFor(post) }), post, "post");
    }
    await wait(gapMs);
  }

  /** Runs something for a linked chat. If the user blocked the bot, the link is removed. */
  async function withChat(userId: string, work: (chatId: string) => Promise<void>) {
    const chat = await links.chatOf(userId);
    if (!chat) return;
    try {
      await work(chat.id);
    } catch (error) {
      if (!(error instanceof TelegramError) || !error.isGone) throw error;
      await links.unlink(userId);
    }
  }

  /** Sends the posts waiting for approval. After a failure it continues where it stopped. */
  const sendWaiting = (userId: string, { intro, since }: { intro: string; since: Date }) =>
    withChat(userId, async (chatId) => {
      const waiting = (await posts.listWaiting(userId)).filter((post) => post.writing !== "writing");
      const sent = await db
        .select({ postId: telegramMessages.postId, version: telegramMessages.version })
        .from(telegramMessages)
        .where(and(eq(telegramMessages.chatId, chatId), eq(telegramMessages.userId, userId), gte(telegramMessages.createdAt, since)));
      const left = waiting.filter((post) => !sent.some((row) => row.postId === post.id && row.version === post.version));
      if (left.length === waiting.length) {
        await telegram.sendMessage(chatId, intro);
        await wait(gapMs);
      }
      for (const post of left) await sendPost(userId, chatId, post);
      const clean = waiting.filter((post) => post.problems.length === 0).length;
      if (left.length > 0 && clean > 1) {
        await telegram.sendMessage(chatId, "Read them all? Posts with a warning are left for you to decide.", {
          buttons: [[{ text: `Approve the ${clean} without warnings`, data: "all" }]],
        });
      }
    });

  async function approveAll(userId: string, chatId: string) {
    const shown = await db
      .select({ id: telegramMessages.postId, version: telegramMessages.version, messageId: telegramMessages.messageId })
      .from(telegramMessages)
      .where(and(eq(telegramMessages.chatId, chatId), eq(telegramMessages.userId, userId), eq(telegramMessages.kind, "post")));
    // Only versions that were shown in full in this chat.
    const wanted = (await posts.listWaiting(userId)).filter(
      (post) => post.problems.length === 0 && shown.some((row) => row.id === post.id && row.version === post.version),
    );
    const { done } = await posts.decide(userId, "approved", wanted.map(({ id, version }) => ({ id, version })));
    for (const { id, version } of done) {
      const post = await posts.find(userId, id);
      for (const row of shown.filter((row) => row.id === id && row.version === version)) {
        if (post) await telegram.setButtons(chatId, row.messageId, buttonsFor(post));
      }
    }
    return done.length;
  }

  async function approvedText(userId: string, publishAt: Date | null) {
    if (!publishAt) return "Approved";
    const [user] = await db.select({ timeZone: users.timeZone }).from(users).where(eq(users.id, userId));
    const time = new Intl.DateTimeFormat("en-GB", {
      weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: user?.timeZone ?? "UTC",
    }).format(publishAt);
    return `Approved. It goes out on ${time}.`;
  }

  async function pressButton(press: NonNullable<Update["callback_query"]>) {
    const chat = press.message?.chat;
    const userId = chat?.type === "private" && press.from.id === chat.id ? await links.userOf(String(chat.id)) : null;
    if (!chat || !press.message || !userId) return telegram.answerButton(press.id, NOT_LINKED);
    const chatId = String(chat.id);

    if (press.data === "all") {
      const total = await approveAll(userId, chatId);
      return telegram.answerButton(press.id, total > 0 ? `Approved: ${total}` : "Nothing left to approve.");
    }

    const [, action, id, version] = /^(yes|no|undo|edit|note):([\da-f-]{36}):([\da-z]+)$/.exec(press.data ?? "") ?? [];
    const post = id ? await posts.find(userId, id) : null;
    if (!action || !post) return telegram.answerButton(press.id, "That post no longer exists.");
    if (post.version !== parseInt(version!, 36)) {
      await telegram.setButtons(chatId, press.message.message_id, []);
      return telegram.answerButton(press.id, "This post has changed. Send /review to see the latest version.");
    }

    if (action === "edit" || action === "note") {
      const isOpen = post.writing !== "writing" && post.status !== "approved" && post.status !== "skipped";
      if (!isOpen) {
        await telegram.setButtons(chatId, press.message.message_id, buttonsFor(post));
        return telegram.answerButton(press.id, post.writing === "writing" ? "It's still being written." : "Undo your decision first.");
      }
      const question =
        action === "edit"
          ? "Reply to this message with the full new text of the post. The first paragraph becomes the opening line."
          : "Reply to this message with what should change, for example: make it shorter.";
      await remember(
        userId,
        await telegram.sendMessage(chatId, question, { askFor: action === "edit" ? "The new text" : "What should change?" }),
        post,
        action,
      );
      return telegram.answerButton(press.id);
    }

    const decision: Decision = action === "yes" ? "approved" : action === "no" ? "skipped" : "reopen";
    let done: PublicPost[];
    try {
      ({ done } = await posts.decide(userId, decision, [{ id: post.id, version: post.version }]));
    } catch (error) {
      if (!(error instanceof PostRequestError)) throw error;
      return telegram.answerButton(press.id, error.message);
    }
    const now = await posts.find(userId, post.id);
    if (now) await telegram.setButtons(chatId, press.message.message_id, buttonsFor(now));
    const said = { approved: await approvedText(userId, done[0]?.publishAt ?? null), skipped: "Skipped", reopen: "It's waiting for you again" }[decision];
    return telegram.answerButton(press.id, done.length > 0 ? said : "That didn't work. Send /review to see the latest version.");
  }

  /** The user answered one of our questions. */
  async function readReply(userId: string, chatId: string, text: string, questionId: number) {
    const [question] = await db
      .select()
      .from(telegramMessages)
      .where(
        and(eq(telegramMessages.chatId, chatId), eq(telegramMessages.messageId, questionId), eq(telegramMessages.userId, userId)),
      );
    if (question?.kind !== "edit" && question?.kind !== "note") return telegram.sendMessage(chatId, HELP);
    const post = await posts.find(userId, question.postId);
    if (!post) return telegram.sendMessage(chatId, "That post no longer exists.");
    if (post.version !== question.version) {
      return telegram.sendMessage(chatId, "This post changed after you pressed the button. Send /review to see the latest version.");
    }
    try {
      if (question.kind === "note") {
        await posts.rewrite(userId, post.id, text.slice(0, 500), { tellTelegram: true });
        await telegram.sendMessage(chatId, "Writing it again. The new version will appear here.");
        // If the queue is down, the worker still finds the post within a minute.
        await options.queueDrafts([{ id: post.id, userId }]).catch(() => {});
        return;
      }
      const [first, ...rest] = text.trim().split(/\n\s*\n/);
      const changes = rest.length > 0 ? { hook: first!, body: rest.join("\n\n") } : { hook: "", body: first! };
      await posts.edit(userId, post.id, changes);
      await sendPost(userId, chatId, (await posts.find(userId, post.id))!);
    } catch (error) {
      if (!(error instanceof PostRequestError)) throw error;
      await telegram.sendMessage(chatId, error.message);
    }
  }

  async function readMessage(message: Message) {
    const { chat, from, text } = message;
    // Groups are ignored, so nobody else can see or approve posts.
    if (chat.type !== "private" || from?.id !== chat.id || !text) return;
    const chatId = String(chat.id);
    const code = /^\/start ([\w-]{1,64})$/.exec(text)?.[1];
    if (code) {
      const result = await links.link(code, { id: chatId, name: from.username ? `@${from.username}` : (from.first_name ?? "Telegram") });
      const answers = {
        linked: `Linked. Posts that need your approval will arrive here.\n\n${HELP}`,
        expired: "That link has expired or was already used. Make a new one in the dashboard.",
        taken: "This Telegram is already linked to another account. Send /stop first, then open the link again.",
      };
      return telegram.sendMessage(chatId, answers[result]);
    }
    const userId = await links.userOf(chatId);
    if (!userId) return telegram.sendMessage(chatId, NOT_LINKED);
    if (text === "/stop") {
      await links.unlink(userId);
      return telegram.sendMessage(chatId, "Unlinked. Nothing more will be sent here.");
    }
    if (text === "/review") {
      const waiting = await posts.listWaiting(userId);
      if (waiting.length === 0) return telegram.sendMessage(chatId, "Nothing is waiting for you.");
      return options.queueWaiting(userId);
    }
    if (message.reply_to_message) return readReply(userId, chatId, text, message.reply_to_message.message_id);
    return telegram.sendMessage(chatId, HELP);
  }

  return {
    sendWaiting,

    /** Does nothing if the user has no linked chat. */
    tell: (userId: string, text: string) => withChat(userId, async (chatId) => void (await telegram.sendMessage(chatId, text))),

    /** Sends the new version of posts that were rewritten from Telegram. */
    async sendRewritten() {
      for (const post of await posts.takeRewritten()) {
        await withChat(post.userId, (chatId) => sendPost(post.userId, chatId, post));
      }
    },

    async handle(update: Update) {
      if (update.callback_query) await pressButton(update.callback_query);
      else if (update.message) await readMessage(update.message);
    },
  };
}

export type TelegramBot = ReturnType<typeof createTelegramBot>;

/** Asks Telegram for news in a loop. Needs no public address, so it also works on a laptop. */
export function startTelegramPolling({ telegram, bot }: { telegram: Telegram; bot: TelegramBot }) {
  const stopped = new AbortController();
  const loop = (async () => {
    let offset: number | undefined;
    let failures = 0;
    while (!stopped.signal.aborted) {
      try {
        for (const update of await telegram.getUpdates(offset, 25, stopped.signal)) {
          // Confirmed even if it fails, or one bad message would block everyone.
          offset = update.update_id + 1;
          await bot.handle(update).catch((error) => console.error("A Telegram message failed:", (error as Error).message));
        }
        failures = 0;
      } catch (error) {
        if (stopped.signal.aborted) break;
        failures++;
        console.error("Telegram problem:", (error as Error).message);
        await wait(Math.min(60_000, 1000 * 2 ** failures), undefined, { signal: stopped.signal }).catch(() => {});
      }
    }
  })();
  return {
    async stop() {
      stopped.abort();
      await loop;
    },
  };
}
