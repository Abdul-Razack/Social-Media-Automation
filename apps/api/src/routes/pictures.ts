import type { Media } from "@social/media";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ContentSearch } from "../content-search.ts";
import type { PictureIdeas } from "../picture-ideas.ts";
import { isLoginWall } from "../pictures.ts";
import { AllConnectionsFailedError, NoAiConnectionError } from "../writer.ts";
import type { PostStore } from "../posts.ts";

const MAX_UPLOAD = 12 * 1024 * 1024;
const UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp"];

const perUser = (name: string, max: number) => ({
  config: {
    rateLimit: {
      max, timeWindow: "1 minute", hook: "preHandler" as const, keyGenerator: (request: FastifyRequest) => `${name}:${request.user.id}`,
    },
  },
});

const idParams = z.object({ id: z.uuid() });
const webLink = z
  .string()
  .trim()
  .max(2000, "That link is too long.")
  .refine((value) => /^https:\/\//i.test(value) && URL.canParse(value), "Paste a link that starts with https://");
const pictureBody = z
  .object({
    /** A picture's link, from the source, the web or pasted. */
    link: webLink.optional(),
    /** A fresh screenshot of the project's website. */
    screenshot: z.literal(true).optional(),
    /** The quote card instead of a picture. */
    none: z.literal(true).optional(),
    /** Shows the post's picture again after the quote card was chosen. */
    show: z.literal(true).optional(),
    label: z.string().trim().max(60, "Use 60 characters or fewer.").optional(),
    style: z.enum(["window", "full"]).optional(),
    focus: z.enum(["top", "center", "bottom"]).optional(),
  })
  .refine((body) => [body.link, body.screenshot, body.none, body.show].filter(Boolean).length <= 1, "Choose one picture at a time.");

const NOT_A_PICTURE = "That isn't a picture we can use. Use a JPEG, PNG or WebP at least 500 × 250 pixels.";

/** Choosing and changing a post's picture. Registered behind the login check in app.ts. */
export function pictureRoutes(
  app: FastifyInstance,
  options: {
    store: PostStore;
    media: Pick<Media, "canShow" | "preview" | "savePicture" | "screenshot">;
    search: Pick<ContentSearch, "images">;
    ideas: PictureIdeas;
    allow: (url: string) => Promise<boolean>;
  },
) {
  const { store, media } = options;
  const notFound = (reply: FastifyReply) => reply.status(404).send({ message: "That draft no longer exists." });
  const readId = (request: FastifyRequest) => idParams.safeParse(request.params).data?.id;

  // Uploads arrive as the picture itself, not as a form.
  app.addContentTypeParser(UPLOAD_TYPES, { parseAs: "buffer", bodyLimit: MAX_UPLOAD }, (_request, body, done) => done(null, body));

  app.get("/api/posts/:id/pictures", async (request, reply) => {
    const id = readId(request);
    const choices = id && (await store.pictureChoices(request.user.id, id));
    return choices ? choices : notFound(reply);
  });

  app.put("/api/posts/:id/picture", perUser("picture", 30), async (request, reply) => {
    const id = readId(request);
    if (!id) return notFound(reply);
    const body = pictureBody.parse(request.body);
    let picture: string | null | undefined;
    let label = body.label;
    if (body.none) picture = null;
    if (body.link) {
      if (!(await media.canShow(body.link))) return reply.status(422).send({ message: NOT_A_PICTURE });
      picture = body.link;
    }
    if (body.screenshot) {
      const choices = await store.pictureChoices(request.user.id, id);
      if (!choices) return notFound(reply);
      if (!choices.website) return reply.status(422).send({ message: "This project has no website to take a picture of." });
      const shot = await media.screenshot(choices.website, options.allow).catch(() => null);
      if (!shot || isLoginWall(shot.url, choices.website)) {
        return reply.status(422).send({ message: "The website couldn't be shown. It may be down, or behind a login." });
      }
      picture = shot.file;
      label ??= new URL(choices.website).hostname;
    }
    const post = await store.setPicture(request.user.id, id, { picture, label, style: body.style, focus: body.focus, show: body.show });
    return post ? { post } : notFound(reply);
  });

  /** The user's own picture, kept like a screenshot: only until the post is published. */
  app.post("/api/posts/:id/picture/upload", { ...perUser("picture-upload", 10), bodyLimit: MAX_UPLOAD }, async (request, reply) => {
    const id = readId(request);
    if (!id) return notFound(reply);
    if (!Buffer.isBuffer(request.body)) return reply.status(415).send({ message: NOT_A_PICTURE });
    const file = await media.savePicture(request.body);
    if (!file) return reply.status(422).send({ message: NOT_A_PICTURE });
    const post = await store.setPicture(request.user.id, id, { picture: file });
    return post ? { post } : notFound(reply);
  });

  /** What a topic has of its own, for choosing a picture before the post is made. */
  app.get("/api/posts/topics/:id/pictures", async (request, reply) => {
    const id = readId(request);
    const choices = id && (await store.topicPictures(request.user.id, id));
    return choices || reply.status(404).send({ message: "That topic is gone. Pick another one." });
  });

  /** Searches that find good pictures for a topic, written by the user's AI. Never fails the page: a problem is said in words. */
  app.get("/api/posts/topics/:id/picture-ideas", perUser("picture-ideas", 20), async (request, reply) => {
    const id = readId(request);
    if (!id) return reply.status(404).send({ message: "That topic is gone. Pick another one." });
    try {
      const ideas = await options.ideas.ideas(request.user.id, id);
      return ideas ? { ideas, problem: null } : reply.status(404).send({ message: "That topic is gone. Pick another one." });
    } catch (error) {
      if (error instanceof NoAiConnectionError || error instanceof AllConnectionsFailedError) return { ideas: [], problem: error.message };
      throw error;
    }
  });

  /** A fresh picture of a topic's website, kept until the post is published. */
  app.post("/api/posts/topics/:id/screenshot", perUser("topic-screenshot", 10), async (request, reply) => {
    const id = readId(request);
    const choices = id && (await store.topicPictures(request.user.id, id));
    if (!choices) return reply.status(404).send({ message: "That topic is gone. Pick another one." });
    if (!choices.website) return reply.status(422).send({ message: "This topic has no website to take a picture of." });
    const shot = await media.screenshot(choices.website, options.allow).catch(() => null);
    if (!shot || isLoginWall(shot.url, choices.website)) {
      return reply.status(422).send({ message: "The website couldn't be shown. It may be down, or behind a login." });
    }
    return reply.status(201).send({ picture: shot.file, label: new URL(choices.website).hostname });
  });

  /** A picture for a post that isn't made yet. Kept like any upload; unused ones are cleaned up within the hour. */
  app.post("/api/pictures/upload", { ...perUser("picture-upload", 10), bodyLimit: MAX_UPLOAD }, async (request, reply) => {
    if (!Buffer.isBuffer(request.body)) return reply.status(415).send({ message: NOT_A_PICTURE });
    const picture = await media.savePicture(request.body);
    return picture ? reply.status(201).send({ picture }) : reply.status(422).send({ message: NOT_A_PICTURE });
  });

  /** A small preview of a picture on the web, so choosing one doesn't send the user's browser to other sites. */
  app.get("/api/pictures/preview", perUser("picture-preview", 120), async (request, reply) => {
    const kept = z.string().regex(/^pic-[a-f\d]{64}\.jpg$/);
    const parsed = z.object({ url: z.union([kept, webLink]), size: z.enum(["large"]).optional().catch(undefined) }).safeParse(request.query);
    const preview = parsed.success ? await media.preview(parsed.data.url, { large: parsed.data.size === "large" }).catch(() => null) : null;
    if (!preview) return reply.status(404).send({ message: "No preview." });
    return reply.header("content-type", "image/jpeg").header("cache-control", "private, max-age=3600").send(preview);
  });

  app.get("/api/pictures/search", perUser("picture-search", 20), async (request) => {
    const { q } = z.object({ q: z.string().trim().min(2, "Type at least 2 letters.").max(200) }).parse(request.query);
    return options.search.images(request.user.id, q);
  });
}
