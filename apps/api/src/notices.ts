import { and, asc, eq, lte, schema, sql, type Db } from "@social/db";
import type { Mailer } from "./mailer.ts";
import type { TelegramBot } from "./telegram-bot.ts";

const { notices, reviewSettings, users } = schema;

const BATCH = 200;
/** A notice being sent is left alone this long. If the worker dies, it's tried again after it. */
const LEASE_MS = 5 * 60_000;
const RETRY_MS = 2 * 60_000;

export interface NewNotice {
  userId: string;
  /** The same key is only ever sent once to a user. */
  key: string;
  title: string;
  text: string;
  path: string;
}

/** Saves a notice. Sending happens separately, so a mail problem never holds up anything else. */
export const addNotice = (db: Pick<Db, "insert">, notice: NewNotice) => db.insert(notices).values(notice).onConflictDoNothing();

/** Sends saved notices by email and Telegram. */
export function createNoticeSender(options: {
  db: Db;
  mailer: Mailer;
  bot: Pick<TelegramBot, "tell"> | null;
  appUrl: string;
  tries: number;
}) {
  const { db, bot, appUrl } = options;

  async function email(notice: typeof notices.$inferSelect) {
    const [user] = await db
      .select({ email: users.email, name: users.name, wanted: reviewSettings.email })
      .from(users)
      .leftJoin(reviewSettings, eq(reviewSettings.userId, users.id))
      .where(eq(users.id, notice.userId));
    if (!user || user.wanted === false) return;
    await options.mailer.send({
      to: user.email,
      subject: notice.title,
      text: `Hi ${user.name},\n\n${notice.text}\n\nOpen it here: ${appUrl}${notice.path}\n\nYou can turn off these emails with your weekly review: ${appUrl}/calendar#review`,
    });
  }

  return {
    async sendDue(now = new Date()) {
      const due = await db
        .select({ id: notices.id })
        .from(notices)
        .where(and(sql`${notices.waiting} <> '[]'::jsonb`, lte(notices.nextTryAt, now)))
        .orderBy(asc(notices.nextTryAt))
        .limit(BATCH);
      for (const { id } of due) {
        // Whoever moves nextTryAt first sends it.
        const [notice] = await db
          .update(notices)
          .set({ nextTryAt: new Date(now.getTime() + LEASE_MS) })
          .where(and(eq(notices.id, id), lte(notices.nextTryAt, now)))
          .returning();
        if (!notice) continue;
        let left = notice.waiting;
        for (const way of notice.waiting) {
          try {
            if (way === "email") await email(notice);
            else await bot?.tell(notice.userId, `${notice.title}\n\n${notice.text}\n\n${appUrl}${notice.path}`);
            left = left.filter((other) => other !== way);
            // Saved right away, so a crash doesn't repeat the one that worked.
            await db.update(notices).set({ waiting: left }).where(eq(notices.id, id));
          } catch (error) {
            console.error(`A notice could not be sent by ${way}:`, (error as Error).message);
          }
        }
        if (left.length === 0) continue;
        const failures = notice.failures + 1;
        await db
          .update(notices)
          .set(failures >= options.tries ? { failures, waiting: [] } : { failures, nextTryAt: new Date(now.getTime() + RETRY_MS * 2 ** failures) })
          .where(eq(notices.id, id));
      }
    },
  };
}

export type NoticeSender = ReturnType<typeof createNoticeSender>;
