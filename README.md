# Social Automation

Turns a user's work and the topics they follow into social media posts. The full plan is in [docs/KT.md](docs/KT.md).

**Status:** steps 1 to 5 of the build plan. Users can sign up, save Gemini and Groq keys, test them, and write a sample. If one key fails, the next takes over. They can add public GitHub repos, blogs, news feeds and web pages, which are then read on a timer. The app writes drafts from those items in the user's style, checks them, and makes a quote card and a short video for each. Every week it prepares posts for approval, in the dashboard or in Telegram. Topic search and publishing are not built yet.

## Run it

You need Node 22 or later, pnpm, Docker and FFmpeg. Cards use the fonts on the computer, so install the Noto fonts for languages other than English.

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
| `packages/content` | Writing style, prompts and checks |
| `packages/db` | Tables and migrations |
| `packages/media` | Quote cards and videos |
| `packages/providers` | AI providers, one file each |
| `packages/sources` | Source readers, one file each |
| `packages/telegram` | Telegram messages and buttons |
| `packages/vault` | Encryption for keys and tokens |

To change a table, edit `packages/db/src/schema.ts`, run `pnpm db:generate`, then `pnpm db:migrate`.

## AI providers

Users pick a model for each key from the list their provider gives. The starting model for new keys is in `packages/providers/src/catalog.ts`. Providers retire models often, so update it there when new keys fail with "The provider no longer offers this model".

To add a provider, write one file like `groq.ts`, then add it to `catalog.ts` and `index.ts`.

## Sources

Limits, refresh times, blocked sites and the rest are settings in `.env`. Each one is explained in `.env.example`, and has a default if you leave it out. Users pick their own refresh time and item age within those limits.

**Set `SOURCE_GITHUB_TOKEN` before real users join.** Without it, GitHub allows about 12 repo reads an hour for the whole product. A token with no permissions is enough. Private repos are refused even if the token could open them.

User-typed addresses can't reach this computer or a private network. All reads must go through `safe-fetch.ts`, which does that check.

To add a kind of source, write one file like `feed.ts`, then add it to `catalog.ts` and `index.ts`.

## Drafts

1. The user asks for drafts. The app picks the newest unused items, taking turns between sources.
2. The worker opens the full article if the feed only gave a title, then asks the user's AI for a draft.
3. Plain code checks it: length, phrases to avoid, client names, numbers and links that aren't in the source, the source link, and copied text. If something is wrong, the AI gets one more try. What's still wrong is shown to the user.
4. The card and video are made. They're kept in `data/media`, can be deleted at any time, and are made again when needed.

Client names are removed before anything is sent to the AI. Limits are `DRAFT_` and `MEDIA_` settings in `.env`.

## Weekly approval

At the day and time a user picks, the worker gathers posts: ones still waiting, then finished drafts, then new ones. When they're written, it sends an email and a Telegram message. Unanswered posts stay and join the next review.

- Nobody can approve text they haven't seen. Each change gives a post a new version, and a decision only counts for the version that was shown.
- "Approve all" leaves out posts with a warning.
- Approved posts are locked. Undo the approval to change one.

**To turn on Telegram:** open @BotFather in Telegram, send `/newbot`, and follow the steps. Put the token in `.env` as `TELEGRAM_BOT_TOKEN`, then restart the app. One bot serves every user, and each user links their own chat from the Review page. It needs no public address. Run only one worker at a time, because Telegram gives each message to one reader.

## Master key

`MASTER_KEY` in `.env` encrypts every saved key. **If it is lost, saved keys can't be recovered**, so keep a copy somewhere safe outside Git.

To replace it, move the old value to `MASTER_KEY_PREVIOUS` and set a new `MASTER_KEY`. Saved keys still open. Re-encrypting them with the new key isn't built yet, so keep the old key until it is.
