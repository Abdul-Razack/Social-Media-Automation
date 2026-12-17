import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { sql, type Db } from "@social/db";
import { createAiClients, type AiClients } from "@social/providers";
import type { Telegram } from "@social/telegram";
import type { Vault } from "@social/vault";
import { fromNodeHeaders } from "better-auth/node";
import Fastify, { type FastifyServerOptions } from "fastify";
import { ZodError } from "zod";
import { createAuth } from "./auth.ts";
import { createConnectionStore } from "./connections.ts";
import type { DraftSetup } from "./draft-settings.ts";
import type { Mailer } from "./mailer.ts";
import { createPostStore } from "./posts.ts";
import { createPreferenceStore } from "./preferences.ts";
import { authRoutes } from "./routes/auth.ts";
import { connectionRoutes } from "./routes/connections.ts";
import { createReviewStore, type ReviewLimits } from "./reviews.ts";
import { postRoutes } from "./routes/posts.ts";
import { reviewRoutes } from "./routes/review.ts";
import { sourceRoutes } from "./routes/sources.ts";
import type { SourceSetup } from "./source-settings.ts";
import { createSourceStore } from "./sources.ts";
import { createTelegramLinks } from "./telegram-links.ts";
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
  sources: SourceSetup;
  drafts: DraftSetup;
  reviews: ReviewLimits;
  checkReviews: () => Promise<void>;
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

  // Everything registered in here needs a login.
  await app.register(async (secured) => {
    secured.decorateRequest("user", null as unknown as SignedInUser);

    secured.addHook("onRequest", async (request, reply) => {
      // Stops other websites from using a signed-in visitor's cookies.
      if (!SAFE_METHODS.has(request.method) && request.headers.origin !== options.appUrl) {
        return reply.status(403).send({ message: "This request came from an unknown site." });
      }
      const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
      if (!session) return reply.status(401).send({ message: "Log in to continue." });
      const { id, name, email, timeZone, plan } = session.user;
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
    sourceRoutes(secured, {
      store: createSourceStore({ db: options.db, ...options.sources }),
      limits: options.sources.limits,
    });
    const preferences = createPreferenceStore(options.db, options.drafts.preferenceLimits);
    const posts = createPostStore({ db: options.db, preferences, setup: options.drafts });
    reviewRoutes(secured, {
      reviews: createReviewStore({ db: options.db, posts, limits: options.reviews }),
      posts,
      limits: options.reviews,
      links: createTelegramLinks(options.db, options.telegram.codeMinutes),
      telegram: options.telegram.client,
      checkReviews: options.checkReviews,
      queueDrafts: options.queueDrafts,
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
