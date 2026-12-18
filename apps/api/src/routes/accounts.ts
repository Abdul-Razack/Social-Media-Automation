import { GATEWAY_IDS, PlatformError, PRIVACY_LEVELS } from "@social/platforms";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AccountStore } from "../platform-accounts.ts";

const gatewayParams = z.object({ gateway: z.enum(GATEWAY_IDS) });
const idParams = z.object({ id: z.uuid() });
const keyBody = z.object({
  key: z
    .string()
    .trim()
    .min(12, "That key looks too short. Copy the whole key and try again.")
    .max(4096, "That key is too long.")
    .regex(/^[\x21-\x7e]+$/, "A key can't contain spaces or special letters. Copy it again."),
});
const accountBody = z.object({
  active: z.boolean().optional(),
  format: z.enum(["image", "video"]).optional(),
  privacy: z.enum(PRIVACY_LEVELS.map(({ id }) => id)).optional(),
});
const callbackQuery = z.object({ state: z.string().min(1).max(500), code: z.string().max(5000).optional() });

/** Each call reaches a platform, so it's limited per user. */
const perUserLimit = {
  config: {
    rateLimit: {
      max: 10,
      timeWindow: "1 minute",
      // Runs after the login check, when the user is known.
      hook: "preHandler" as const,
      keyGenerator: (request: FastifyRequest) => `accounts:${request.user.id}`,
    },
  },
};

interface AccountRouteOptions {
  store: AccountStore;
  /** Gives approved posts a time, now that there may be somewhere to post to. */
  plan: (userId: string) => Promise<void>;
}

/** Registered behind the login check in app.ts. */
export function accountRoutes(app: FastifyInstance, { store, plan }: AccountRouteOptions) {
  const notFound = (reply: FastifyReply) => reply.status(404).send({ message: "That account is no longer connected." });
  const readId = (request: FastifyRequest) => idParams.safeParse(request.params).data?.id;

  app.get("/api/accounts", async (request) => ({
    gateways: store.gateways(),
    connections: await store.list(request.user.id),
  }));

  app.post("/api/gateways/:gateway/sign-in", perUserLimit, async (request) => {
    const { gateway } = gatewayParams.parse(request.params);
    return { url: await store.startSignIn(request.user.id, gateway) };
  });

  app.post("/api/gateways/:gateway/key", perUserLimit, async (request, reply) => {
    const { gateway } = gatewayParams.parse(request.params);
    const { key } = keyBody.parse(request.body);
    try {
      await store.connectKey(request.user.id, gateway, key);
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;
      const message = error.kind === "reconnect" ? "This key isn't accepted. Copy it again, or create a new one." : error.message;
      return reply.status(502).send({ message });
    }
    await plan(request.user.id);
    return reply.status(201).send({ connections: await store.list(request.user.id) });
  });

  app.post("/api/account-connections/:id/check", perUserLimit, async (request, reply) => {
    const id = readId(request);
    if (!id || !(await store.check(request.user.id, id))) return notFound(reply);
    await plan(request.user.id);
    return { connections: await store.list(request.user.id) };
  });

  app.delete("/api/account-connections/:id", async (request, reply) => {
    const id = readId(request);
    if (!id || !(await store.disconnect(request.user.id, id))) return notFound(reply);
    return reply.status(204).send();
  });

  app.patch("/api/accounts/:id", async (request, reply) => {
    const id = readId(request);
    const account = id && (await store.update(request.user.id, id, accountBody.parse(request.body)));
    if (!account) return notFound(reply);
    await plan(request.user.id);
    return { account };
  });
}

/**
 * Where a platform sends the user back to. It's a page visit, not a call from
 * our own page, so every answer is a redirect.
 */
export function signInCallbackRoute(
  app: FastifyInstance,
  { store, plan, appUrl, userOf }: AccountRouteOptions & { appUrl: string; userOf: (request: FastifyRequest) => Promise<{ id: string } | null> },
) {
  app.get("/api/gateways/:gateway/callback", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const gateway = gatewayParams.safeParse(request.params).data?.gateway;
    const back = (result: string) =>
      reply.redirect(`${appUrl}/settings/accounts?${new URLSearchParams({ ...(gateway && { gateway }), result })}`);
    const user = await userOf(request);
    if (!user) return reply.redirect(`${appUrl}/login`);
    const query = callbackQuery.safeParse(request.query).data;
    if (!gateway || !query) return back("expired");
    try {
      const connected = await store.finishSignIn(user.id, gateway, query);
      if (!connected) return back(query.code ? "expired" : "cancelled");
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;
      request.log.warn({ gateway, kind: error.kind }, "Could not connect an account");
      return back(error.kind);
    }
    await plan(user.id);
    return back("connected");
  });
}
