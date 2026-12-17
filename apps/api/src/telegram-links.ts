import { createHash, randomBytes } from "node:crypto";
import { and, eq, gte, schema, type Db } from "@social/db";

const { telegramChats, telegramCodes } = schema;
const hash = (code: string) => createHash("sha256").update(code).digest("hex");

/** Which Telegram chat belongs to which user. */
export function createTelegramLinks(db: Db, codeMinutes: number) {
  return {
    /** A code that works once. The user passes it to the bot by opening a link. */
    async createCode(userId: string) {
      const code = randomBytes(24).toString("base64url");
      const expiresAt = new Date(Date.now() + codeMinutes * 60_000);
      await db.transaction(async (tx) => {
        // Asking for a new link turns off the old one.
        await tx.delete(telegramCodes).where(eq(telegramCodes.userId, userId));
        await tx.insert(telegramCodes).values({ codeHash: hash(code), userId, expiresAt });
      });
      return { code, expiresAt };
    },

    async link(code: string, chat: { id: string; name: string }) {
      return db.transaction(async (tx) => {
        const [used] = await tx
          .delete(telegramCodes)
          .where(and(eq(telegramCodes.codeHash, hash(code)), gte(telegramCodes.expiresAt, new Date())))
          .returning({ userId: telegramCodes.userId });
        if (!used) return "expired" as const;
        const [other] = await tx.select().from(telegramChats).where(eq(telegramChats.chatId, chat.id));
        if (other && other.userId !== used.userId) return "taken" as const;
        const values = { chatId: chat.id, name: chat.name };
        await tx
          .insert(telegramChats)
          .values({ userId: used.userId, ...values })
          .onConflictDoUpdate({ target: telegramChats.userId, set: values });
        return "linked" as const;
      });
    },

    async chatOf(userId: string) {
      const [row] = await db.select().from(telegramChats).where(eq(telegramChats.userId, userId));
      return row ? { id: row.chatId, name: row.name } : null;
    },

    async userOf(chatId: string) {
      const [row] = await db.select().from(telegramChats).where(eq(telegramChats.chatId, chatId));
      return row?.userId ?? null;
    },

    async unlink(userId: string) {
      await db.delete(telegramChats).where(eq(telegramChats.userId, userId));
    },
  };
}

export type TelegramLinks = ReturnType<typeof createTelegramLinks>;
