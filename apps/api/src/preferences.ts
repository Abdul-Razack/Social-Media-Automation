import { preferencesSchema, type PreferenceLimits } from "@social/content";
import { eq, schema, type Db } from "@social/db";

const { preferences } = schema;

export function createPreferenceStore(db: Db, limits: PreferenceLimits) {
  const shape = preferencesSchema(limits);
  return {
    async get(userId: string) {
      const [row] = await db.select().from(preferences).where(eq(preferences.userId, userId));
      // A limit may have changed since this was saved, so fall back one setting at a time.
      const values: Record<string, unknown> = { ...row?.values };
      for (;;) {
        const result = shape.safeParse(values);
        if (result.success) return { values: result.data, saved: row !== undefined };
        const bad = result.error.issues.map((issue) => String(issue.path[0])).filter((key) => key in values);
        if (bad.length === 0) throw result.error;
        for (const key of bad) delete values[key];
      }
    },

    async save(userId: string, input: unknown) {
      const values = shape.parse(input);
      await db
        .insert(preferences)
        .values({ userId, values })
        .onConflictDoUpdate({ target: preferences.userId, set: { values, updatedAt: new Date() } });
      return values;
    },
  };
}

export type PreferenceStore = ReturnType<typeof createPreferenceStore>;
