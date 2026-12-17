// Creates .env with fresh secrets. Never overwrites an existing .env,
// because replacing MASTER_KEY would make saved keys unreadable.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

if (existsSync(".env")) {
  console.log(".env already exists, leaving it unchanged.");
} else {
  const secret = () => randomBytes(32).toString("base64");
  const env = readFileSync(".env.example", "utf8")
    .replace(/^MASTER_KEY=$/m, `MASTER_KEY=${secret()}`)
    .replace(/^SESSION_SECRET=$/m, `SESSION_SECRET=${secret()}`);
  writeFileSync(".env", env, { mode: 0o600 });
  console.log("Created .env with new random secrets.");
}
