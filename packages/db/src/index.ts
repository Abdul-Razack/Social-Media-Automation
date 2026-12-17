import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

export * as schema from "./schema.ts";
export { and, asc, count, desc, eq, exists, gt, gte, inArray, isNotNull, isNull, like, lt, lte, ne, notExists, notInArray, or, sql } from "drizzle-orm";
export { runMigrations } from "./migrate.ts";

export function createDb(connectionString: string) {
  const pool = new pg.Pool({ connectionString });
  // Without a handler, a dropped idle connection would crash the process.
  pool.on("error", (error) => console.error("Database connection lost:", error.message));
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}

export type Db = ReturnType<typeof createDb>["db"];
