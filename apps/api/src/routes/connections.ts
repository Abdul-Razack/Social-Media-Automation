import { AI_PROVIDER_IDS, AiError } from "@social/providers";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ConnectionStore } from "../connections.ts";
import { AllConnectionsFailedError, NoAiConnectionError, type Writer } from "../writer.ts";

const createBody = z.object({
  provider: z.enum(AI_PROVIDER_IDS, "Choose a provider from the list."),
  label: z.string().trim().min(1, "Give this connection a name.").max(60, "Use 60 characters or fewer."),
  secret: z
    .string()
    .trim()
    .min(12, "That key looks too short. Copy the whole key and try again.")
    .max(4096, "That key is too long.")
    .regex(/^[\x21-\x7e]+$/, "A key can't contain spaces or special letters. Copy it again."),
});

const tryBody = z.object({
  topic: z.string().trim().min(3, "Type a topic first.").max(200, "Use 200 characters or fewer."),
});

const modelBody = z.object({ model: z.string().min(1, "Choose a model.").max(200) });

const idParams = z.object({ id: z.uuid() });

/** Each call reaches an outside service with the user's key, so it's limited per user. */
const perUserLimit = {
  config: {
    rateLimit: {
      max: 10,
      timeWindow: "1 minute",
      // Runs after the login check, when the user is known.
      hook: "preHandler" as const,
      keyGenerator: (request: FastifyRequest) => `ai:${request.user.id}`,
    },
  },
};

/** Registered behind the login check in app.ts. */
export function connectionRoutes(
  app: FastifyInstance,
  { store, writer }: { store: ConnectionStore; writer: Writer },
) {
  // Same answer for "not yours" and "doesn't exist", so IDs can't be probed.
  const notFound = (reply: FastifyReply) =>
    reply.status(404).send({ message: "That connection no longer exists." });
  const readId = (request: FastifyRequest) => idParams.safeParse(request.params).data?.id;

  app.get("/api/connections", async (request) => ({
    connections: await store.list(request.user.id),
  }));

  app.post("/api/connections", async (request, reply) => {
    const connection = await store.create(request.user.id, createBody.parse(request.body));
    return reply.status(201).send({ connection });
  });

  app.delete("/api/connections/:id", async (request, reply) => {
    const id = readId(request);
    if (!id || !(await store.remove(request.user.id, id))) return notFound(reply);
    return reply.status(204).send();
  });

  async function findModels(request: FastifyRequest, reply: FastifyReply) {
    const id = readId(request);
    try {
      return (id && (await writer.listModels(request.user.id, id))) || notFound(reply);
    } catch (error) {
      if (error instanceof AiError) return reply.status(502).send({ message: error.message });
      throw error;
    }
  }

  app.get("/api/connections/:id/models", perUserLimit, findModels);

  app.patch("/api/connections/:id", perUserLimit, async (request, reply) => {
    const { model } = modelBody.parse(request.body);
    const found = await findModels(request, reply);
    if (!("models" in found)) return found;
    // Only what the provider lists for this key, so nothing made up is ever sent to it.
    if (!found.models.some(({ id }) => id === model)) {
      return reply.status(400).send({ message: "Choose a model from the list." });
    }
    const connection = await store.setModel(request.user.id, readId(request)!, model);
    return connection ? { connection } : notFound(reply);
  });

  app.post("/api/connections/:id/test", perUserLimit, async (request, reply) => {
    const id = readId(request);
    const connection = id && (await writer.test(request.user.id, id));
    return connection ? { connection } : notFound(reply);
  });

  app.post("/api/connections/:id/use-first", async (request, reply) => {
    const id = readId(request);
    if (!id || !(await store.useFirst(request.user.id, id))) return notFound(reply);
    return { connections: await store.list(request.user.id) };
  });

  app.post("/api/ai/try", perUserLimit, async (request, reply) => {
    const { topic } = tryBody.parse(request.body);
    try {
      const { text, label, model, skipped } = await writer.write(
        request.user.id,
        {
          system:
            "Write one short social media post, 2 to 3 plain sentences, about the topic given. Don't invent facts, numbers or names. Reply with the post only.",
          prompt: topic,
        },
        // Someone is watching the page, so move on quickly and don't repeat.
        { attemptTimeoutMs: 12_000, retries: 0, signal: AbortSignal.timeout(27_000) },
      );
      return { text, label, model, skipped: skipped.map(({ label, message }) => ({ label, message })) };
    } catch (error) {
      if (error instanceof NoAiConnectionError) {
        return reply.status(409).send({ message: error.message });
      }
      if (error instanceof AllConnectionsFailedError) {
        return reply.status(502).send({ message: error.message });
      }
      throw error;
    }
  });
}
