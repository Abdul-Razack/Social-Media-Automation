import { SOURCE_TYPE_IDS, SourceError } from "@social/sources";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Range, SourceLimits } from "../source-settings.ts";
import type { SourceStore } from "../sources.ts";

const PAGE_SIZE = 30;

const within = ({ min, max }: Range, name: string, unit: string) => {
  const message = `${name} must be between ${min} and ${max} ${unit}.`;
  return z.number(message).int(message).min(min, message).max(max, message);
};

const author = z
  .string()
  .trim()
  .regex(/^[a-z\d-]{1,39}$/i, "That doesn't look like a GitHub username.");

const idParams = z.object({ id: z.uuid() });
const itemQuery = z.object({
  source: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
const blockBody = z.object({ blocked: z.boolean() });

/** Each call reads someone else's site, so it's limited per user. */
const perUserLimit = {
  config: {
    rateLimit: {
      max: 10,
      timeWindow: "1 minute",
      // Runs after the login check, when the user is known.
      hook: "preHandler" as const,
      keyGenerator: (request: FastifyRequest) => `source:${request.user.id}`,
    },
  },
};

/** Registered behind the login check in app.ts. */
export function sourceRoutes(app: FastifyInstance, { store, limits }: { store: SourceStore; limits: SourceLimits }) {
  const options = {
    maxAgeDays: within(limits.maxAgeDays, "Age", "days").optional(),
    refreshHours: within(limits.refreshHours, "Refresh time", "hours").optional(),
  };
  const addBody = z.object({
    type: z.enum(SOURCE_TYPE_IDS, "Choose a type from the list."),
    address: z.string().trim().min(1, "Paste a link first.").max(2000, "That link is too long."),
    author: author.optional(),
    mine: z.boolean().optional(),
    ...options,
  });
  const updateBody = z.object({
    name: z.string().trim().min(1, "Give this source a name.").max(120, "Use 120 characters or fewer.").optional(),
    active: z.boolean().optional(),
    author: author.nullable().optional(),
    mine: z.boolean().optional(),
    ...options,
  });

  // Same answer for "not yours" and "doesn't exist", so IDs can't be probed.
  const notFound = (reply: FastifyReply, thing = "source") =>
    reply.status(404).send({ message: `That ${thing} no longer exists.` });
  const readId = (request: FastifyRequest) => idParams.safeParse(request.params).data?.id;

  /** Tells the user why a source couldn't be read. */
  async function explain<T>(reply: FastifyReply, work: () => Promise<T>) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof SourceError) return reply.status(422).send({ message: error.message });
      throw error;
    }
  }

  app.get("/api/sources", async (request) => ({
    sources: await store.list(request.user.id),
    limits: {
      maxSources: limits.maxSources,
      maxAgeDays: limits.maxAgeDays,
      refreshHours: limits.refreshHours,
    },
  }));

  app.post("/api/sources", perUserLimit, async (request, reply) => {
    const input = addBody.parse(request.body);
    return explain(reply, async () =>
      reply.status(201).send({ source: await store.add(request.user.id, input) }),
    );
  });

  app.patch("/api/sources/:id", perUserLimit, async (request, reply) => {
    const id = readId(request);
    const changes = updateBody.parse(request.body);
    return explain(reply, async () => {
      const source = id && (await store.update(request.user.id, id, changes));
      return source ? { source } : notFound(reply);
    });
  });

  app.post("/api/sources/:id/refresh", perUserLimit, async (request, reply) => {
    const id = readId(request);
    const source = id && (await store.refresh(request.user.id, id));
    return source ? { source } : notFound(reply);
  });

  app.delete("/api/sources/:id", async (request, reply) => {
    const id = readId(request);
    if (!id || !(await store.remove(request.user.id, id))) return notFound(reply);
    return reply.status(204).send();
  });

  app.get("/api/items", async (request) => {
    const { source, page } = itemQuery.parse(request.query);
    return store.listItems(request.user.id, { sourceId: source, page, pageSize: PAGE_SIZE });
  });

  app.patch("/api/items/:id", async (request, reply) => {
    const id = readId(request);
    const { blocked } = blockBody.parse(request.body);
    const item = id && (await store.setBlocked(request.user.id, id, blocked));
    return item ? { item } : notFound(reply, "item");
  });
}
