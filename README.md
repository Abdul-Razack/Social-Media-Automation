# Social Automation

Turns a user's work and the topics they follow into social media posts. The full plan is in [docs/KT.md](docs/KT.md).

**Status:** step 1 of the build plan. Accounts, separate data per user, and the encrypted vault work. AI keys can be saved but not tested or used yet.

## Run it

You need Node 22 or later, pnpm and Docker.

```sh
pnpm install
pnpm bootstrap   # first time only: creates .env, starts services, sets up the database
pnpm dev
```

| Address | What it is |
|---|---|
| http://localhost:3000 | The dashboard |
| http://localhost:8025 | Local inbox. Password reset emails arrive here during development |

Stop the app with Ctrl+C. Stop Postgres, Redis and the inbox with `docker compose stop`.

## Check it

```sh
pnpm test        # uses a separate test database
pnpm typecheck
```

## Layout

| Folder | Contents |
|---|---|
| `apps/api` | Backend (`server.ts`) and timed jobs (`worker.ts`) |
| `apps/dashboard` | Next.js dashboard. It passes `/api/*` to the backend |
| `packages/db` | Tables and migrations |
| `packages/vault` | Encryption for keys and tokens |

To change a table, edit `packages/db/src/schema.ts`, run `pnpm db:generate`, then `pnpm db:migrate`.

## Master key

`MASTER_KEY` in `.env` encrypts every saved key. **If it is lost, saved keys can't be recovered**, so keep a copy somewhere safe outside Git.

To replace it, move the old value to `MASTER_KEY_PREVIOUS` and set a new `MASTER_KEY`. Saved keys still open. Re-encrypting them with the new key isn't built yet, so keep the old key until it is.
