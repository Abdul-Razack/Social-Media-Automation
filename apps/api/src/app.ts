import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { sql, type Db } from "@social/db";
import { createAiClients, type AiClients } from "@social/providers";
import type { Telegram } from "@social/telegram";
import type { Vault } from "@social/vault";
import { fromNodeHeaders } from "better-auth/node";
import Fastify, { type FastifyRequest, type FastifyServerOptions } from "fastify";
import { ZodError } from "zod";
import { createAuth } from "./auth.ts";
import { createConnectionStore } from "./connections.ts";
import type { DraftSetup } from "./draft-settings.ts";
import type { Mailer } from "./mailer.ts";
import { createMediaLinks } from "./media-links.ts";
import { createAccountStore } from "./platform-accounts.ts";
import { createPlanner } from "./planner.ts";
import { createPlanStore, type PlanLimits } from "./plans.ts";
import { createPostStore } from "./posts.ts";
import { createPreferenceStore } from "./preferences.ts";
import type { PublishSetup } from "./publish-settings.ts";
import { createPublisher } from "./publisher.ts";
import { accountRoutes, signInCallbackRoute } from "./routes/accounts.ts";
import { authRoutes } from "./routes/auth.ts";
import { connectionRoutes } from "./routes/connections.ts";
import { createReviewStore, type ReviewLimits } from "./reviews.ts";
import { planRoutes } from "./routes/plan.ts";
import { mediaRoute, postRoutes } from "./routes/posts.ts";
import { reviewRoutes } from "./routes/review.ts";
import { scheduleRoutes } from "./routes/schedule.ts";
import { findRoutes } from "./routes/find.ts";
import { pictureRoutes } from "./routes/pictures.ts";
import { githubTokenRoutes } from "./routes/github-token.ts";
import { sourceRoutes } from "./routes/sources.ts";
import { createSchedule } from "./schedule.ts";
import type { SourceSetup } from "./source-settings.ts";
import { createSourceStore } from "./sources.ts";
import { createContentSearch, type ContentSearch } from "./content-search.ts";
import { createBrowserGuard } from "./pictures.ts";
import { createSearchKeyStore } from "./search-keys.ts";
import { createGithubTokenStore } from "./github-tokens.ts";
import { createTelegramLinks } from "./telegram-links.ts";
import { createPictureIdeas } from "./picture-ideas.ts";
import { createWriter } from "./writer.ts";

export interface SignedInUser {
  id: string;
  name: string;
  email: string;
  timeZone: string;
  plan: string;
}

declare module "fastify" {
  interface FastifyRequest {
    user: SignedInUser;
  }
}

export interface AppOptions {
  db: Db;
  vault: Vault;
  mailer: Mailer;
  /** Tests pass fakes here. */
  aiClients?: AiClients;
  /** Tests pass a fake GitHub here, for checking a user's own token. */
  githubFetch?: typeof fetch;
  /** Tests pass fake search services here. */
  searchFetch?: typeof fetch;
  /** Tests only: lets the browser open this computer's addresses. */
  allowPrivateNetwork?: boolean;
  sources: SourceSetup;
  drafts: DraftSetup;
  reviews: ReviewLimits;
  checkReviews: () => Promise<void>;
  plans: PlanLimits;
  publishing: PublishSetup;
  checkPublishing: () => Promise<void>;
  telegram: { client: Pick<Telegram, "getMe"> | null; codeMinutes: number };
  /** Tells the worker there are drafts to write. */
  queueDrafts: (posts: { id: string; userId: string }[]) => Promise<void>;
  appUrl: string;
  sessionSecret: string;
  rateLimit?: boolean;
  logger?: FastifyServerOptions["logger"];
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export async function buildApp(options: AppOptions) {
  const app = Fastify({
    logger: options.logger ?? false,
    // Only the dashboard on this machine may report a visitor's address.
    trustProxy: "loopback",
    bodyLimit: 1024 * 1024,
  });
  const limited = options.rateLimit ?? true;

  const auth = createAuth({
    db: options.db,
    mailer: options.mailer,
    appUrl: options.appUrl,
    secret: options.sessionSecret,
    rateLimit: limited,
    onMailError: (error) => app.log.error({ err: error }, "Could not send an email"),
  });

  await app.register(helmet);
  if (limited) await app.register(rateLimit, { max: 300, timeWindow: "1 minute" });

  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({ message: error.issues[0]?.message ?? "Check the form." });
    }
    const status = error.statusCode ?? 500;
    if (status < 500) return reply.status(status).send({ message: error.message });
    request.log.error({ err: error }, "Request failed");
    return reply.status(500).send({ message: "Something went wrong on our side. Try again." });
  });

  app.get("/api/health", async () => {
    await options.db.execute(sql`select 1`);
    return { status: "ok" };
  });

  authRoutes(app, { auth, appUrl: options.appUrl });

  const signedInUser = async (request: FastifyRequest) =>
    (await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }))?.user ?? null;
  const schedule = createSchedule({ db: options.db, limits: options.publishing.limits });
  const accounts = createAccountStore({ db: options.db, vault: options.vault, setup: options.publishing });
  const links = createMediaLinks(options.vault, options.appUrl);
  const preferences = createPreferenceStore(options.db, options.drafts.preferenceLimits);
  const posts = createPostStore({ db: options.db, preferences, setup: options.drafts, schedule });
  signInCallbackRoute(app, { store: accounts, plan: schedule.planNow, appUrl: options.appUrl, userOf: signedInUser });
  mediaRoute(app, { store: posts, setup: options.drafts, links });

  // Everything registered in here needs a login.
  await app.register(async (secured) => {
    secured.decorateRequest("user", null as unknown as SignedInUser);

    secured.addHook("onRequest", async (request, reply) => {
      // Stops other websites from using a signed-in visitor's cookies.
      if (!SAFE_METHODS.has(request.method) && request.headers.origin !== options.appUrl) {
        return reply.status(403).send({ message: "This request came from an unknown site." });
      }
      const user = await signedInUser(request);
      if (!user) return reply.status(401).send({ message: "Log in to continue." });
      const { id, name, email, timeZone, plan } = user;
      request.user = { id, name, email, timeZone: timeZone ?? "UTC", plan: plan ?? "free" };
      reply.header("cache-control", "no-store");
    });

    secured.get("/api/me", async (request) => ({ user: request.user }));
    const store = createConnectionStore(options.db, options.vault);
    const writer = createWriter({
      store,
      clients: options.aiClients ?? createAiClients(),
      onFailure: (details) => app.log.warn(details, "An AI connection failed"),
    });
    connectionRoutes(secured, { store, writer });
    const githubTokens = createGithubTokenStore({
      db: options.db, vault: options.vault, apiUrl: options.sources.githubApiUrl, fetch: options.githubFetch,
    });
    const sourceStore = createSourceStore({ db: options.db, ...options.sources, githubToken: githubTokens.get });
    sourceRoutes(secured, { store: sourceStore, limits: options.sources.limits });
    githubTokenRoutes(secured, { store: githubTokens, sources: sourceStore });
    const search: ContentSearch = createContentSearch({
      fetch: options.searchFetch,
      userAgent: options.sources.userAgent,
      githubApiUrl: options.sources.githubApiUrl,
      githubToken: githubTokens.get,
      keys: { get: (userId) => searchKeys.get(userId) },
      read: options.sources.read,
      timeoutMs: options.sources.limits.readTimeoutMs,
    });
    const searchKeys = createSearchKeyStore({ db: options.db, vault: options.vault, check: search.checkKey });
    const browserGuard = createBrowserGuard({ blockedHosts: options.sources.blockedHosts, allowPrivateNetwork: options.allowPrivateNetwork });
    findRoutes(secured, { search, keys: searchKeys, sources: sourceStore, media: options.drafts.media, allow: browserGuard });
    pictureRoutes(secured, {
      store: posts, media: options.drafts.media, search, allow: browserGuard,
      ideas: createPictureIdeas({ db: options.db, writer, preferences }),
    });
    accountRoutes(secured, { store: accounts, plan: schedule.planNow });
    const plans = createPlanStore({ db: options.db, schedule, limits: options.plans });
    const reviews = createReviewStore({ db: options.db, posts, limits: options.reviews, plans });
    planRoutes(secured, {
      planner: createPlanner({ db: options.db, store: plans, posts, reviews, schedule, limits: options.plans }),
      schedule,
      reviews,
      limits: options.plans,
      maxTimes: options.publishing.limits.maxTimes,
      queueDrafts: options.queueDrafts,
      checkReviews: options.checkReviews,
    });
    scheduleRoutes(secured, {
      schedule,
      publisher: createPublisher({
        db: options.db, vault: options.vault, accounts, setup: options.publishing, media: options.drafts.media, links,
      }),
      accounts,
      limits: options.publishing.limits,
      checkPublishing: options.checkPublishing,
      moveReview: async (userId) => void (await reviews.saveSettings(userId, await reviews.getSettings(userId))),
    });
    reviewRoutes(secured, {
      reviews,
      hasPlan: async (userId) => (await plans.get(userId)) !== null,
      posts,
      limits: options.reviews,
      links: createTelegramLinks(options.db, options.telegram.codeMinutes),
      telegram: options.telegram.client,
      checkReviews: options.checkReviews,
      queueDrafts: options.queueDrafts,
      replan: schedule.replan,
    });
    postRoutes(secured, {
      store: posts,
      preferences,
      connections: store,
      setup: options.drafts,
      queue: options.queueDrafts,
    });
  });

  return app;
}
