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
  return { sessions: sessions.length, verifications: verifications.length };
}
