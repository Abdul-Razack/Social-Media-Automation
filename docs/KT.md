# Social media automation: KT document

Version 2 · Dec 17, 2026 · Abu

This replaces the first KT. The main changes are:

- The product is a multi-user SaaS from the start, not a private tool.
- The internet is a main source alongside GitHub, and both are in the first version.
- Users paste their own AI keys.
- LinkedIn is the main platform and comes first. Its posts go through Buffer, a scheduling service that each user connects, because LinkedIn's terms restrict automated posting through our own app without its approval.
- Buffer is used for LinkedIn only. Every other platform connects directly through its own official API.
- Users approve posts in one weekly batch instead of every day.
- Billing is a separate stage, after the basic workflow works.

## 1. Aim and scope

Anyone can sign up, connect their accounts, and turn their own work and the topics they follow into social media posts. The system finds material, writes drafts in the user's style, gets the user's approval, and publishes automatically to a plan the user sets.

**The four stages**

1. **Source:** raw material from GitHub, the internet (RSS feeds, web pages, topic search), or both.
2. **Content:** the material becomes a post draft, shaped by the user's saved preferences.
3. **Schedule:** the user sets a time period and post count, and the system plans dates and times.
4. **Platform:** the approved post goes to the user's account. The first version covers LinkedIn through Buffer, and Instagram, Facebook Pages and YouTube through direct connections.

**In the first version:** accounts and login, connections, GitHub and internet sources, text drafts, quote cards, a short video made from a quote card, weekly approval, the planner, and automatic posting to LinkedIn (through Buffer), Instagram, Facebook Pages and YouTube.

**Later:** billing, Threads, Bluesky, X, a direct LinkedIn connection, notes as a source, screenshots, diagrams, richer video, and analytics.

**Never:** automatic connection requests, automatic comments, scraping LinkedIn, copying web articles or images, AI-generated images, and publishing without approval.

**First user profile:** a full stack developer showing ERP, SaaS and Azure work on LinkedIn. This is an example setup, not a limit on the product.

## 2. What the user does

1. Signs up and logs in.
2. Pastes an AI key and presses Test.
3. Connects Buffer, after linking LinkedIn inside their Buffer account.
4. Adds sources: GitHub repos, internet sources, or both.
5. Sets preferences: tone, style, banned phrases and examples of their writing.
6. Sets a plan, for example 3 posts a week for 30 days, with allowed days, times and time zone.
7. Optionally links Telegram for approvals and reminders.
8. Once a week, reviews the coming week's drafts together: approve, edit, skip, or pick another hook. Approved posts then publish by themselves.

## 3. Architecture

```
 GitHub ──┐
          ├─► Items ─► Draft ─► Quality ─► Weekly ───► Schedule ─┬► Buffer ─► LinkedIn
 Internet ┘            ▲        check      approval               └► Instagram, Facebook, YouTube
                       │                                   ▲
                  user's AI key                    user's Buffer and platform access
                       └───────── encrypted vault ─────────┘
```

The backend runs every stage as queued jobs. Every record belongs to one user, and every request checks that ownership.

### Technology

| Layer | Choice | Notes |
|---|---|---|
| Backend and workers | Node.js with TypeScript | Same language as the dashboard |
| Dashboard | Next.js (React) | |
| Database | Postgres | |
| Queue and timed jobs | BullMQ with Redis | Needs a process that is always running |
| GitHub source | GitHub App with Octokit | The user chooses which repos it can see |
| Internet source | RSS parser, page fetch with Readability, a search API adapter | The search provider is not chosen yet |
| AI text | Adapters for Gemini and Groq. Claude, OpenAI and compatible URLs can follow | User's own key |
| Publishing: LinkedIn | Buffer API | Buffer publishes at the planned time |
| Publishing: other platforms | One direct adapter per platform, using official APIs | Our own queue publishes at the planned time |
| Quote cards | Drawn with sharp (Pango text), so right-to-left and Indian languages work | Uses the fonts on the server |
| Media files | Object storage with public links | Missing from the first KT. Instagram fetches images from a public address |
| Approvals | Dashboard, plus one shared Telegram bot | |
| Secrets | AES-256-GCM, master key in an environment variable | |
| Hosting | Docker Compose on one always-on server | A personal PC would miss posts when it is off |

n8n and Remotion are removed from the plan. They add work without helping the first version.

## 4. Connections

| Connection | How the user connects | Whose credentials |
|---|---|---|
| Gemini or another AI provider | Pastes a key | User's own |
| Web search provider | Pastes a key, only if they use topic search | User's own |
| Buffer, for LinkedIn only | Clicks Connect and approves access (OAuth). The owner can paste a personal Buffer key for their own account while testing | User's own Buffer account, through the product's Buffer app |
| LinkedIn, direct (later) | Clicks Connect, logs in on LinkedIn, clicks Allow | The product's app, with a separate token per user |
| Instagram, Facebook Page, YouTube | Clicks Connect, logs in on the platform, clicks Allow | The product's app on each platform, with a separate token per user |
| Bluesky (later) | Pastes an app password, or approves access | User's own |
| GitHub | Clicks Connect, then picks repos | The product's app, with separate access per user |
| Telegram | Opens the bot and presses Start | The product's bot, with a chat link per user |

- A user can save several connections of each type, each with a label, status and last test result.
- Each AI connection uses the model the user picks from the provider's own live list.
- AI connections are used in the order the user chooses. If one fails, the next one takes over.
- **Gemini's free plan lets Google use what is sent to improve its products** ([pricing page](https://ai.google.dev/gemini-api/docs/pricing), checked Dec 17, 2026). The app shows this when a user adds a Gemini key. Private repo content should not be sent through a free Gemini key.
- **Buffer personal keys are only for the key owner's own use.** Buffer's docs say apps used by other people should use OAuth.
- **LinkedIn has no "bring your own developer app" option.** Its terms say not to require users to get their own credentials, and not to share client secrets. See section 8.
- A hosted product cannot reach Ollama running on a user's PC. Ollama only works if the product is self-hosted or the model has a public URL.

## 5. Sources

Every source returns the same shape: title, text, links, date, source, and a privacy level. A new source is one new file that follows this interface.

### GitHub

- Reads commits, pull requests, releases and README files, grouped by project and theme.
- **Public repos** can be used normally. The user pastes the repo link, and can keep only one person's work.
- **Private repos** are off by default. If a user turns one on, names, client details and secrets are removed before drafting, and the draft is marked so the user checks it closely. The user is responsible for having permission to post about that work.
- **Blocked** items are never used.

### Internet

| Type | What the user adds | Needs a key |
|---|---|---|
| RSS feed | A feed address | No |
| Web page | A page address | No |
| Topic search | Keywords, such as "Azure cost optimisation" | Yes, a search provider key |

Rules for internet content:

- Write an original post with the user's own view. Never copy or closely reword an article.
- Keep the link and credit the source in the post.
- Every fact and number in the draft must appear in the source text.
- Do not reuse images from the web.
- Respect each site's terms and robots.txt. Do not bypass paywalls or logins. Never use LinkedIn pages as a source.
- Skip old articles and repeats. Today a repeat means the same link. Spotting the same story on two sites comes with drafting.
- Some feeds, such as Hacker News, only carry a title and a link. Drafting opens the full article first, and skips the item if it can't.
- Treat fetched text as untrusted. Instructions hidden in a page must never control the AI or the system.

### Mixing sources

Each plan has a source mix, for example 2 GitHub posts and 1 internet post a week. If one source has nothing suitable, the planner uses the other. A user with no GitHub account can run on internet sources alone.

## 6. Content, approval and schedule

**Content**

1. Combine the item with the user's preferences into a brief: angle, key points and format.
2. Ask the user's AI connection for a draft with 2 to 3 hook options.
3. Add a quote card if the format needs one. Instagram always needs an image. YouTube needs a video, made from the quote card with FFmpeg.
4. Check for banned phrases, names on the user's client list, text that is too long, missing source credit, and numbers that do not appear in the source.
5. If a check fails, regenerate once. If it fails again, show the draft with the problem marked.

Old work must be described as a retrospective, never as new.

**Approval**

Every post needs approval. Once a week the user gets the next week's drafts in one list and can approve them together. A post with no answer stays in the list and joins the next review. Only approved posts have a saved time, so an unanswered post moves to the next free one by itself.

A full auto mode without approval may be added later, as a choice the user turns on, once drafts have proved reliable.

**Schedule**

The planner fills the calendar slots and keeps 7 drafts ready ahead of time. The user picks days and times, and the number of posts a week follows from them. Each weekly review holds one post for every free time until the next review. A daily job refreshes sources and tops up the drafts. A separate job handles each post at its own time. This replaces the first KT's flow of making one post per day from start to finish.

**Publishing modes**

| Mode | What happens at the planned time | When it is used |
|---|---|---|
| **Automatic through Buffer** | Our system hands the approved post to Buffer, which publishes it straight away | LinkedIn only, from the first version |
| **Automatic, direct** | Our system publishes the approved post by itself | All other platforms. LinkedIn only if LinkedIn approves it |
| **Post now** | The user gets a reminder with a "Post now" button, and their click publishes the post | Optional LinkedIn fallback for users without Buffer |

LinkedIn posts are handed to Buffer at their planned time, not earlier. An earlier version of this plan sent them ahead of time. Waiting means a user can move or undo a post until it goes out, with nothing to change in Buffer, and Buffer's limit of 10 waiting posts never matters.

A post goes to every account that's switched on at that moment. With several accounts on one platform, all start switched off, so nothing lands on a client's Page by surprise. If the server was off and a post is more than 6 hours late, it gets its next free time instead, so a pile of old posts never goes out at once.

Failed posts retry, then alert the user by email and Telegram. A reminder goes out about 15 hours before a posting time that has nothing approved, at most once a day. Before a retry, the system checks whether the first attempt went through, so nothing is posted twice.

## 7. Data model

Every table except `users` carries a user ID.

| Table | Holds |
|---|---|
| `users` | Login, time zone, plan (everyone starts on "free") |
| `connections` | Type (ai, search, platform, source, messaging), provider, label, encrypted secret, expiry, status, last tested |
| `ai_routes` | The order AI connections are tried for each task |
| `sources` | Type, settings, last fetched |
| `items` | Source, title, text, link, date, privacy level, used flag |
| `preferences` | Tone, style, banned phrases, client names, writing examples, card colours |
| `review_settings` | Day, time and number of posts for the weekly review |
| `reviews` | One batch of posts to approve, and why it is short |
| `telegram_chats`, `telegram_codes`, `telegram_messages` | Linked chats, single-use link codes, and which message shows which post |
| `posts` | Item, text, hook options, media, status, approval time, planned time |
| `accounts` | One place to post to, such as a Facebook Page: what to post there, and whether it's switched on |
| `sign_ins` | Sign-ins on a platform that were started but not finished |
| `posting_settings` | The days and times posts go out, and whether posting is paused |
| `post_targets` | One post going to one account: time, status, encrypted progress, platform post ID, link, error |
| `plans` | Start, end, source mix, reminders on or off, and what is missing. The days and times are in `posting_settings` |
| `notices` | Reminders and alerts, and how each one still has to be sent |
| `usage` | Drafts and posts per user per month, ready for billing |

**Post status:** draft, awaiting approval, approved, skipped.

**Target status:** scheduled, publishing, published, failed. This is tracked per platform, because one can succeed while another fails.

## 8. LinkedIn rules

Checked against LinkedIn's official pages on Dec 17, 2026. This is a reading of the terms, not legal advice.

### What LinkedIn says

| Topic | Rule | Effect on the product |
|---|---|---|
| Posting to a user's own profile | The "Share on LinkedIn" product gives the `w_member_social` permission by self-service [1] | Development can start without waiting for approval |
| Automated posting | The general API terms forbid using the APIs "to automate posting on the LinkedIn Services" [2] | Post through Buffer. A direct connection uses "Post now" until the product is approved. This also applies to the owner's own account |
| Self-serve limits | Self-serve apps must not rely on the APIs "as a fundamental aspect of your business", or expect more than 100,000 lifetime users [2] | A paid product built around LinkedIn posting should apply for the approved route |
| Users' own credentials | "Do not require your Users to obtain their own Access Credentials" [2] | One-click Connect only |
| Charging | No incremental fees for access to LinkedIn's content or APIs [2] | Charge for the product's own features, never for LinkedIn access |
| Token life | 60 days. Automatic refresh is only for approved partners [3] | Remind users to reconnect before expiry |
| Daily limits | 150 requests per member and 100,000 per app on the self-serve share product [4] | Enough for this use |
| Reading comments | `r_member_social` is closed, and LinkedIn is not accepting requests [5] | Comment follow-up is removed from the plan |
| Data deletion | A user's LinkedIn data and tokens must be deleted when they ask or close their account [2] | Account deletion is needed before launch |
| Legal pages | The app needs its own user agreement and privacy policy [2] | Both are needed before outside users join |

### The first version: Buffer

LinkedIn's own site lists Buffer as a partner for scheduling posts, including on personal profiles [10]. Buffer holds the LinkedIn connection, so the first version does not need its own LinkedIn app.

- Buffer's API can schedule posts that publish automatically [11].
- Other users connect with OAuth through a Buffer app client [12]. Callback addresses need HTTPS, even in local development.
- Buffer access tokens last about an hour. Refresh tokens change on every use, and reusing an old one disconnects the user, so only one process may refresh a token at a time [12].
- The free plan includes API access and 10 queued posts per channel. This is how many can wait at once, not a total. Posts are handed over at their planned time, so they don't fill it. Paid plans start at $60 a year for one channel [13].
- **Confirm with Buffer before launch that a paid SaaS is allowed.** Its docs support third-party apps, but its terms describe "internal" use of the API [14].

### The direct route: Community Management API

This is LinkedIn's reviewed program for social media management products. It covers managing posts on individual profiles, and includes the `w_member_social` posting permission and post analytics [5][6]. Its own terms take priority over the general API terms where the two conflict [7].

It requires [8]:

- A **registered legal organisation** with a commercial use case.
- A verified business email, a website and a privacy policy. Personal email addresses are rejected.
- A LinkedIn Page for the organisation, whose super admin verifies the app.
- A new developer app with no other LinkedIn products on it [5].
- Development access first, limited to 500 requests per app and 100 per member [5], then Standard access after a screen recording and review. The upgrade must happen within 12 months [9].

The pages reviewed do not say outright that scheduled automatic posting is allowed under this program. **Describe scheduling clearly in the application and get LinkedIn's answer before turning on automatic mode.**

### Sources

1. [Getting access to LinkedIn APIs](https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access)
2. [LinkedIn API Terms of Use](https://www.linkedin.com/legal/l/api-terms-of-use), sections 1.4, 2.2, 3.1, 4.4, 5.1 and 8.2
3. [Authorization code flow](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow)
4. [Share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin)
5. [Community Management overview](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview)
6. [Marketing API permissions](https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access)
7. [LinkedIn Marketing API Terms](https://www.linkedin.com/legal/l/marketing-api-terms), sections 1.3 and 1.6
8. [Community Management app review](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review)
9. [Marketing API FAQ](https://learn.microsoft.com/en-us/linkedin/marketing/lms-faq)
10. [LinkedIn: schedule posts with marketing partners](https://business.linkedin.com/advertise/partners/resources/schedule-posts-on-linkedin)
11. [Buffer: posts and scheduling](https://developers.buffer.com/guides/posts-and-scheduling.md)
12. [Buffer: building apps](https://developers.buffer.com/guides/building-apps.md)
13. [Buffer pricing](https://buffer.com/pricing)
14. [Buffer terms](https://buffer.com/legal), section 6

## 9. Rules for the other platforms

Checked on Dec 17, 2026. These platforms connect directly, without Buffer.

| Platform | Posting limit | Needed for the owner's account | Needed for other users |
|---|---|---|---|
| Instagram (business or creator) | Meta's page gives both 50 and 100 posts per 24 hours [15]. Plan for 50. Captions up to 2,200 characters | No app review [16] | Meta app review and business verification [16] |
| Facebook Page | No fixed number found. The API supports scheduled posts [17] | Expected to need no review. Confirm | Expected to need Meta review. Confirm |
| Threads | 250 posts per 24 hours [18] | Expected to need no review. Confirm | Expected to need Meta review. Confirm |
| Bluesky | 11,666 new records per day [19] | None known. Confirm | None known. Confirm |
| YouTube | 100 uploads per day, shared by all users of the product [20] | A video for every post | Google app verification may be needed. Confirm |
| X | Paid: $0.015 per post, or $0.20 with a link [21] | Payment per post | Payment per post. Decide who pays |

- Instagram image posts need a JPEG at a public address when the post is published [15]. Videos can be uploaded directly, so Reels work without one.
- Posts made while the Meta app is in Development mode can only be seen by people with a role on the app [23].
- While the Google app's status is "Testing", a connection stops working after 7 days [24].
- Instagram no longer requires a linked Facebook Page if the user connects with Instagram Login or Unified Login [16]. The first version uses Facebook Login, which does need one, because one login then covers both Facebook and Instagram.
- Instagram access lasts 60 days and can be refreshed before it expires [16].
- Since November 2, 2026, YouTube no longer forces uploads from unverified apps to private [22].
- Recheck this table before building each adapter.

### Sources

15. [Instagram content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing.md)
16. [Instagram platform overview](https://developers.facebook.com/documentation/instagram-platform/overview.md)
17. [Facebook Pages posts](https://developers.facebook.com/documentation/pages-api/posts.md)
18. [Threads overview](https://developers.facebook.com/documentation/threads/overview.md)
19. [Bluesky rate limits](https://docs.bsky.app/docs/advanced-guides/rate-limits)
20. [YouTube quota costs](https://developers.google.com/youtube/v3/determine_quota_cost)
21. [X API pricing](https://docs.x.com/x-api/getting-started/pricing)
22. [YouTube API revision history](https://developers.google.com/youtube/v3/revision_history)
23. [Meta app modes](https://developers.facebook.com/documentation/development/build-and-test/app-modes.md)
24. [Google OAuth: refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)

## 10. Security

- Encrypt every key and token. Keep the master key out of the code, the database and Git, and support key rotation.
- After saving, show only the last 4 characters of a key. Never return a full key to the browser or write one to logs.
- Check ownership on every request, and test that one user cannot reach another user's data.
- Custom AI addresses, RSS feeds and web pages are all addresses typed in by users. Block them from reaching private or internal networks.
- Use HTTPS, secure login, and rate limits on login, connection tests and fetches.
- Set limits per user, so one heavy account cannot slow down the others.
- Deleting an account removes the user's data, keys and tokens.

## 11. Build plan

**Progress:** steps 1 to 7 are built, except topic search, which needs a search provider to be chosen. Step 7 was tested with a simulated 30-day plan. It is done when a real plan has run for a week. Step 6 was tested against pretend platforms only. It is done when a real post appears on each of the owner's accounts, which needs the Buffer key and the Meta and Google apps. Telegram still needs a real bot token and a check on a phone. Step 4 still needs its 10 good drafts from real sources with a real AI key. Content checks are done by code, not by the AI.

Finish each step on real data before starting the next. The first KT's week estimates are removed because the scope has changed. Estimate again once step 1 is planned in detail.

### Stage 1: Basic workflow

| Step | Work | Done when |
|---|---|---|
| 1. Foundation | Repo, database, queue, signup and login, separate data per user, vault | Two test users cannot see each other's data, and a test secret is stored encrypted |
| 2. AI connections | Paste key, test button, Gemini and a second provider, routing and fallback | Two keys pass the test, and the fallback works |
| 3. Sources | GitHub, RSS, web pages, then topic search | One repo and one feed both produce clean items |
| 4. Content | Preferences, brief, draft, hooks, quality checks, quote cards, short video from a quote card | 5 good drafts from GitHub and 5 from the internet, each with an image and a video |
| 5. Approval | Weekly review in the dashboard and Telegram | A week of drafts can be approved, edited or skipped from both |
| 6. Publishing | LinkedIn through Buffer, then Meta (Instagram and Facebook Page), then Google (YouTube). The owner's accounts first | An approved post appears on each of the owner's accounts at its planned time, with no click |
| 7. Planner | Plan form, calendar, source mix, reminders, retries, failure alerts | A 30-day plan fills and runs for a week |

**Stage 1 is done when** a new person can sign up and get a planned post published without help. LinkedIn must work for any user. Instagram, Facebook and YouTube open to other users once Meta and Google have completed any reviews they require.

**Alongside Stage 1:** ask Buffer to confirm commercial use. Create the Meta and Google developer apps before step 6, and start Meta's app review and business verification as soon as posting works. If a direct LinkedIn connection is wanted, apply for the Community Management API as soon as the organisation, website and privacy policy are ready, because LinkedIn does not commit to a review time.

**Before outside users join:** terms, privacy policy, account deletion and a security review.

### Stage 2: SaaS billing

Plans, payments, usage limits, a free trial and an admin page. An "AI included" plan for users without their own key is an option.

### Stage 3: Growth

Add Threads and Bluesky, then X if the cost makes sense. Each one is tested on the owner's account first.

Also in this stage: a direct LinkedIn connection if approved, analytics, notes, screenshots and richer video.

### Testing

- Unit tests for each adapter, using fake responses.
- Tests that users' data stays separate.
- A dry-run mode that does everything except publish.
- One full test with a real account before each release.

## 12. Project structure and setup

```
social-automation/
  apps/
    api/            backend, queue workers, scheduler
    dashboard/      Next.js app
  packages/
    db/             tables and migrations
    sources/        one file per source adapter
    content/        briefs, prompts, quality checks
    media/          quote cards and videos
    providers/      AI provider adapters
    platforms/      one file per platform adapter
    vault/          encryption and connection storage
  docker-compose.yml
  .env.example
```

**Environment variables**

| Variable | Purpose |
|---|---|
| `DATABASE_URL`, `REDIS_URL` | Database and queue |
| `MASTER_KEY` | 32-byte key that encrypts secrets |
| `SESSION_SECRET` | Login sessions |
| `APP_URL` | Public HTTPS address used for connection callbacks |
| `BUFFER_CLIENT_ID`, `BUFFER_CLIENT_SECRET` | The product's Buffer app client |
| `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID` | The product's Meta app, for Instagram and Facebook |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | The product's Google app, for YouTube |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | The product's LinkedIn app, only for the later direct connection |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` | The product's GitHub App |
| `TELEGRAM_BOT_TOKEN` | The shared bot. Chat IDs are stored per user in the database |
| `STORAGE_URL`, `STORAGE_KEY` | Media files |

Users' own keys and tokens are never environment variables.

## 13. Risks

| Risk | Response |
|---|---|
| Buffer changes its price, limits or rules, or does not allow the SaaS | Keep publishing behind the adapter interface, so another service or a direct connection can replace it |
| Users do not want a separate Buffer account | Guide them through setup, and compare services that work inside the product, such as Ayrshare, once there are paying users |
| LinkedIn rejects or delays direct approval | Continue with Buffer |
| Meta rejects the app or the business verification | Keep those platforms limited to the owner's accounts until it is solved. LinkedIn through Buffer is not affected |
| A publishing service fails at the planned time | Alert the user and offer copy-and-paste posting as a backup |
| LinkedIn retires an API version | Keep the version in one setting and review it regularly |
| Client data appears in a post | Private repos off by default, details removed, client name check, approval on every post |
| A post copies an article or gets a fact wrong | Original writing, source credit, fact check against the source, approval |
| Posts sound generic | Writing examples, banned phrases, hook choices, user edits |
| A user's AI key fails or runs out | Fallback connection and a clear alert |
| The master key leaks | Keep it out of Git, rotate it, and re-encrypt stored secrets |
| Failures go unnoticed | Failure alerts are built. A daily health message for the owner is not built yet |

## 14. Open decisions

1. **Does Buffer allow a paid SaaS on its API?** Get a written answer before launch.
2. **Is there a registered organisation?** It is needed for Meta's business verification and for a direct LinkedIn connection. Opening Instagram and Facebook to other users depends on it. LinkedIn through Buffer does not.
3. **Private repos:** confirm they are off by default, and turned on by the user with details removed.
4. **Web search provider:** choose one for topic search. RSS and web pages can be built first without it.
5. **Server:** choose where the always-on server runs.

## 15. Handover checklist

- [ ] Repository and server access are shared.
- [ ] `.env.example` is complete, and the master key process is explained.
- [ ] The Buffer app client, Meta app, Google app, GitHub App and Telegram bot exist, with callback addresses set.
- [ ] Buffer's answer on commercial use is recorded.
- [ ] The status of any LinkedIn Community Management application is recorded.
- [ ] One AI connection and one Buffer connection pass the test.
- [ ] GitHub and internet sources both produce drafts.
- [ ] A dry run works without publishing.
- [ ] One real post has been published and logged.
- [ ] Terms, privacy policy and account deletion are live.
- [ ] The person taking over has added one new source or platform by following the interface.
