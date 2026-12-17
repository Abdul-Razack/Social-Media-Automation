# Social Automation

Turns a user's work and the topics they follow into social media posts. The full plan is in [docs/KT.md](docs/KT.md).

**Status:** steps 1 and 2 of the build plan. Users can sign up, save Gemini and Groq keys, test them, and write a sample. If one key fails, the next takes over. Sources, drafts and publishing are not built yet.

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
| `packages/providers` | AI providers, one file each |
| `packages/vault` | Encryption for keys and tokens |

To change a table, edit `packages/db/src/schema.ts`, run `pnpm db:generate`, then `pnpm db:migrate`.

## AI providers

Models are set in `packages/providers/src/catalog.ts`. Providers retire models often. If users see "The provider no longer offers the model we use", update the model there.

To add a provider, write one file like `groq.ts`, then add it to `catalog.ts` and `index.ts`.

## Master key

`MASTER_KEY` in `.env` encrypts every saved key. **If it is lost, saved keys can't be recovered**, so keep a copy somewhere safe outside Git.

To replace it, move the old value to `MASTER_KEY_PREVIOUS` and set a new `MASTER_KEY`. Saved keys still open. Re-encrypting them with the new key isn't built yet, so keep the old key until it is.
