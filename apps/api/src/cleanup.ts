import { lt, schema, type Db } from "@social/db";

/** Removes expired logins and used-up reset links. */
export async function cleanUpExpired(db: Db, now = new Date()) {
  const sessions = await db
    .delete(schema.sessions)
    .where(lt(schema.sessions.expiresAt, now))
    .returning({ id: schema.sessions.id });
  const verifications = await db
    .delete(schema.verifications)
    .where(lt(schema.verifications.expiresAt, now))
    .returning({ id: schema.verifications.id });
  await db.delete(schema.telegramCodes).where(lt(schema.telegramCodes.expiresAt, now));
  await db.delete(schema.signIns).where(lt(schema.signIns.expiresAt, now));
  // Buttons this old are no longer useful.
  const old = new Date(now.getTime() - 90 * 86_400_000);
  await db.delete(schema.telegramMessages).where(lt(schema.telegramMessages.createdAt, old));
  await db.delete(schema.notices).where(lt(schema.notices.createdAt, old));
  return { sessions: sessions.length, verifications: verifications.length };
}
