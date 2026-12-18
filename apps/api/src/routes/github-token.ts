import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { GithubTokenError, type GithubTokenStore } from "../github-tokens.ts";

const tokenBody = z.object({
  token: z
    .string("Paste your GitHub token.")
    .trim()
    .refine((value) => !/^https?:\/\/|github\.com\//i.test(value), "That's a link. Paste repo links under Add a source, and the token here.")
    .refine((value) => /^[\w-]{20,255}$/.test(value), "That doesn't look like a GitHub token. It starts with github_pat_ or ghp_."),
});

/** Registered behind the login check in app.ts. */
export function githubTokenRoutes(app: FastifyInstance, { store }: { store: GithubTokenStore }) {
  app.get("/api/github-token", async (request) => ({ token: await store.status(request.user.id) }));

  app.get(
    "/api/github-token/repos",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute", hook: "preHandler" as const, keyGenerator: (request: FastifyRequest) => `github-repos:${request.user.id}` } } },
    async (request, reply) => {
      try {
        const repos = await store.repos(request.user.id);
        if (!repos) return reply.status(404).send({ message: "Save a GitHub token first." });
        return { repos };
      } catch (error) {
        if (error instanceof GithubTokenError) return reply.status(error.statusCode).send({ message: error.message });
        throw error;
      }
    },
  );

  app.put(
    "/api/github-token",
    {
      config: {
        rateLimit: {
          max: 10, timeWindow: "1 minute", hook: "preHandler" as const, keyGenerator: (request: FastifyRequest) => `github-token:${request.user.id}`,
        },
      },
    },
    async (request, reply) => {
      const parsed = tokenBody.safeParse(request.body);
      if (!parsed.success) return reply.status(400).send({ message: parsed.error.issues[0]?.message ?? "Paste your GitHub token." });
      try {
        return { token: await store.save(request.user.id, parsed.data.token) };
      } catch (error) {
        if (error instanceof GithubTokenError) return reply.status(error.statusCode).send({ message: error.message });
        throw error;
      }
    },
  );

  app.delete("/api/github-token", async (request, reply) => {
    await store.remove(request.user.id);
    return reply.status(204).send();
  });
}
