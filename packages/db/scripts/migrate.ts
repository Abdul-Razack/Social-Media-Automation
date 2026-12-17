import { runMigrations } from "../src/migrate.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set. Run `pnpm bootstrap` first.");
await runMigrations(url);
console.log("Database is up to date.");
