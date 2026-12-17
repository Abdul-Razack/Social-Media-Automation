import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ConnectionStore } from "../connections.ts";
import { AI_PROVIDERS } from "../providers.ts";

const createBody = z.object({
  provider: z.enum(AI_PROVIDERS, "Choose a provider from the list."),
  label: z.string().trim().min(1, "Give this connection a name.").max(60, "Use 60 characters or fewer."),
  secret: z
    .string()
    .trim()
    .min(12, "That key looks too short. Copy the whole key and try again.")
    .max(4096, "That key is too long.")
    .regex(/^\S+$/, "A key can't contain spaces. Copy it again."),
});

const idParams = z.object({ id: z.uuid() });

/** Registered behind the login check in app.ts. */
export function connectionRoutes(app: FastifyInstance, options: { store: ConnectionStore }) {
  app.get("/api/connections", async (request) => ({
    connections: await options.store.list(request.user.id),
  }));

  app.post("/api/connections", async (request, reply) => {
    const body = createBody.parse(request.body);
    const connection = await options.store.create(request.user.id, { type: "ai", ...body });
    return reply.status(201).send({ connection });
  });

  app.delete("/api/connections/:id", async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const removed = params.success && (await options.store.remove(request.user.id, params.data.id));
    // Same answer for "not yours" and "doesn't exist", so IDs can't be probed.
    if (!removed) return reply.status(404).send({ message: "That connection no longer exists." });
    return reply.status(204).send();
  });
}
