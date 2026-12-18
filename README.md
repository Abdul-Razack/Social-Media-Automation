# Social Automation

Turns a user's work and the topics they follow into social media posts. The full plan is in [docs/KT.md](docs/KT.md).

**Status:** steps 1 to 7 of the build plan, which is the whole basic workflow. Users can sign up, save Gemini and Groq keys, test them, and write a sample. If one key fails, the next takes over. They can add public GitHub repos, blogs, news feeds and web pages, which are then read on a timer. The app writes drafts from those items in the user's style, checks them, and makes a quote card and a short video for each. Every week it prepares posts for approval, in the dashboard or in Telegram. Approved posts then go out by themselves to LinkedIn, Facebook Pages, Instagram and YouTube. A plan keeps the calendar filled, and sends reminders and alerts. Topic search is not built yet.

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
| `apps/dashboard` | Next.js dashboard. It passes `/api/*` to the backend. Pages: Home, Posts, Calendar, Sources, Settings, and a setup wizard at `/setup`. Old addresses like `/review` redirect, so links in sent emails keep working |
| `packages/content` | Writing style, prompts and checks |
| `packages/db` | Tables and migrations |
| `packages/media` | Quote cards and videos |
| `packages/platforms` | Buffer, Meta and Google, one file each |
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

**Set `SOURCE_GITHUB_TOKEN` before real users join.** Without it, GitHub allows about 12 repo reads an hour for the whole product. A token with no permissions is enough. Each user can also paste their own token on the Sources page; it is checked with GitHub, stored encrypted, and used for that user's repos in place of this one. With it they can pick repos from a list, and add private repos the token can read. Private repos are refused with the server's token, and posts written from a private repo carry no link to it.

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

**To turn on Telegram:** open @BotFather in Telegram, send `/newbot`, and follow the steps. Put the token in `.env` as `TELEGRAM_BOT_TOKEN`, then restart the app. One bot serves every user, and each user links their own chat from Settings > Notifications. It needs no public address. Run only one worker at a time, because Telegram gives each message to one reader.

## The plan

A plan (called Autopilot in the dashboard) has a length (or no end) and a mix of GitHub and internet posts. It fills the posting times, which are set in one place: the Calendar page.

- **Drafts ahead:** `PLAN_DRAFTS_AHEAD` drafts are kept ready. They are topped up every `PLAN_FILL_HOURS`, or after 5 minutes if something was missing, such as a key.
- **Weekly review:** a running plan switches it on, and decides how many posts it needs: one for each free time until the next review. The first review starts as soon as there are drafts.
- **Mix:** if one kind of source runs out, the other fills in. 0 leaves a kind out completely.
- **Calendar:** only approved posts have a saved time. Drafts and waiting posts are shown where they would go, so one that isn't approved in time moves on by itself.
- **Reminders and alerts** are saved in the `notices` table first, then sent by email and to the linked Telegram chat. Each has a key, so it's only sent once. If one way fails, only that one is tried again.

Users get a message when a posting time comes close and nothing is approved, when a post fails, when drafts can't be written, when a plan runs short, and when it ends.

## Publishing

1. Approving a post gives it the user's next free time. They pick the days and times on the Calendar page, and can move one post or send it now from Posts > Scheduled.
2. When that time comes, the worker makes one "target" for each account that's switched on, and sends it. One account can fail while another works.
3. Temporary problems are tried again, with longer and longer waits. Refusals stop at once and show why, with a "Try again" button.

**A post never goes out twice.** Progress is saved after every step. If an answer gets lost, the next try first looks on the platform for the post, and only sends it if it isn't there. Any new platform must do the same: see `once.ts`.

**Try it safely first.** With `PUBLISH_DRY_RUN=true`, everything runs except the posting itself. For YouTube, a user can also choose Private or Unlisted.

### Connect the platforms

Each platform needs an app that you create once for the whole product. Put its ID and secret in `.env`, then restart. Until then, Settings > Social accounts says "Not set up on this server yet". The callback address is `APP_URL` followed by the path below, and it must match exactly.

| Platform | Where to create the app | Callback path | Settings |
|---|---|---|---|
| LinkedIn | [LinkedIn developer portal](https://www.linkedin.com/developers/apps), with the products "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect" | `/api/gateways/linkedin/callback` | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` |
| LinkedIn through Buffer (optional) | Buffer, [Settings > API](https://publish.buffer.com/settings/api) > App Clients. Choose a private client | `/api/gateways/buffer/callback` | `BUFFER_CLIENT_ID`, `BUFFER_CLIENT_SECRET` |
| Facebook, Instagram | [Meta app dashboard](https://developers.facebook.com/apps), with Facebook Login and the Instagram API | `/api/gateways/meta/callback` | `META_APP_ID`, `META_APP_SECRET`, and `META_CONFIG_ID` for Facebook Login for Business |
| YouTube | [Google Cloud console](https://console.cloud.google.com/apis/credentials), a web application client, with YouTube Data API v3 switched on | `/api/gateways/google/callback` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |

- **LinkedIn** posts to the user's own profile. Its access lasts 60 days and can't be renewed by an app like this, so users connect again; they're warned a week before. LinkedIn doesn't let such apps look through a member's posts, so if an answer gets lost while posting, the post is marked "couldn't confirm" instead of being sent again; trying again from the Posts page sends it. `LINKEDIN_API_VERSION` is a month (YYYYMM): LinkedIn retires each one after about a year. Once LinkedIn's app is set up, Buffer is hidden unless it has its own app too.
- **Buffer** only accepts HTTPS callbacks, even on localhost. To try LinkedIn before you have a web address, leave its settings empty and paste your own Buffer key in Settings > Social accounts. Buffer says keys are for your own account only, so set up the app before other people join.
- **Meta:** while the app is in Development mode, only people with a role on it can connect, and only they can see the posts. Other users need App Review and Business Verification. With Facebook Login for Business, choose the "User access token" type.
- **Instagram** needs a business or creator account linked to a Facebook Page. It fetches images from a public address, so image cards only work once `APP_URL` is a real HTTPS website. Until then it posts the video as a Reel.
- **Google:** while the app's status is "Testing", users have to connect again every 7 days. Publish the app to stop that. Google may ask to verify it first.
- All YouTube uploads share one limit of 100 a day for the whole product.

To add a platform, write one file like `google.ts`, then add it to `catalog.ts`, `index.ts` and `apps/api/src/publish-settings.ts`.

## Master key

`MASTER_KEY` in `.env` encrypts every saved key. **If it is lost, saved keys can't be recovered**, so keep a copy somewhere safe outside Git.

To replace it, move the old value to `MASTER_KEY_PREVIOUS` and set a new `MASTER_KEY`. Saved keys still open. Re-encrypting them with the new key isn't built yet, so keep the old key until it is.
