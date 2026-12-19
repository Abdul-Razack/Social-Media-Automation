import { readFile } from "node:fs/promises";
import type { Media } from "@social/media";
import { SEARCH_PLACES, SourceError, WEB_SEARCH_SERVICES } from "@social/sources";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ContentSearch } from "../content-search.ts";
import { isLoginWall } from "../pictures.ts";
import { SearchKeyError, type SearchKeyStore } from "../search-keys.ts";
import { SourceRequestError, type SourceStore } from "../sources.ts";

const perUser = (name: string, max: number) => ({
  config: {
    rateLimit: {
      max, timeWindow: "1 minute", hook: "preHandler" as const, keyGenerator: (request: FastifyRequest) => `${name}:${request.user.id}`,
    },
  },
});

const webLink = z
  .string("Pick a result first.")
  .trim()
  .max(2000, "That link is too long.")
  .refine((value) => /^https?:\/\//i.test(value) && URL.canParse(value), "That link doesn't look right.");
const kind = z.enum(["page", "repo"]).default("page");

const searchQuery = z.object({
  q: z.string("Type what to search for.").trim().min(2, "Type at least 2 letters.").max(200, "Use 200 characters or fewer."),
  places: z
    .string()
    .default("hackernews,devto,github")
    .transform((value) => [...new Set(value.split(","))])
    .pipe(z.array(z.enum(SEARCH_PLACES, "Pick where to search.")).min(1, "Pick where to search.")),
  newest: z.enum(["0", "1"]).default("0").transform((value) => value === "1"),
});
const previewQuery = z.object({ url: webLink, kind });
const useBody = z.object({ url: webLink, kind });
const keyBody = z.object({
  service: z.enum(WEB_SEARCH_SERVICES.map(({ id }) => id) as ["brave", "tavily"], "Pick a search service."),
  key: z
    .string("Paste your key.")
    .trim()
    .refine((value) => /^[\w-]{10,255}$/.test(value), "That doesn't look like a key. Copy it again."),
});

/** Registered behind the login check in app.ts. */
export function findRoutes(
  app: FastifyInstance,
  options: {
    search: ContentSearch;
    keys: SearchKeyStore;
    sources: SourceStore;
    media: Pick<Media, "screenshot">;
    allow: (url: string) => Promise<boolean>;
  },
) {
  const fail = (reply: FastifyReply, error: unknown) => {
    if (error instanceof SourceError) return reply.status(422).send({ message: error.message });
    if (error instanceof SourceRequestError || error instanceof SearchKeyError) {
      return reply.status(error.statusCode).send({ message: error.message });
    }
    throw error;
  };

  app.get("/api/find", perUser("find", 30), async (request) => {
    const { q, places, newest } = searchQuery.parse(request.query);
    return options.search.search(request.user.id, { query: q, places, newest });
  });

  /** A readable copy of a result, like a reader view. */
  app.get("/api/find/preview", perUser("find-preview", 30), async (request, reply) => {
    const { url, kind: type } = previewQuery.parse(request.query);
    try {
      return { preview: await options.search.preview(request.user.id, { url, kind: type }) };
    } catch (error) {
      return fail(reply, error);
    }
  });

  /** A picture of the page as a browser shows it. Slow, so it's asked for separately. */
  app.get("/api/find/screenshot", perUser("find-screenshot", 10), async (request, reply) => {
    const { url } = previewQuery.parse(request.query);
    const shot = await options.media.screenshot(url, options.allow).catch(() => null);
    if (!shot || isLoginWall(shot.url, url)) return reply.status(404).send({ message: "No picture of this page could be taken." });
    const bytes = await readFile(shot.path);
    return reply.header("content-type", "image/jpeg").header("cache-control", "private, max-age=3600").send(bytes);
  });

  /** Adds a result as a source, or gives back the one already added. */
  app.post("/api/find/use", perUser("find-use", 10), async (request, reply) => {
    const { url, kind: type } = useBody.parse(request.body);
    try {
      const source = await options.sources.add(
        request.user.id,
        { type: type === "repo" ? "github" : "page", address: url },
        { reuse: true },
      );
      return reply.status("existed" in source ? 200 : 201).send({ source });
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.get("/api/search-key", async (request) => ({ key: await options.keys.status(request.user.id) }));

  app.put("/api/search-key", perUser("search-key", 10), async (request, reply) => {
    const parsed = keyBody.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ message: parsed.error.issues[0]?.message ?? "Paste your key." });
    try {
      return { key: await options.keys.save(request.user.id, parsed.data.service, parsed.data.key) };
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.delete("/api/search-key", async (request, reply) => {
    await options.keys.remove(request.user.id);
    return reply.status(204).send();
  });
}
