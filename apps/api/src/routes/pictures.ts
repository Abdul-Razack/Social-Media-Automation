import type { Media } from "@social/media";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ContentSearch } from "../content-search.ts";
import { isLoginWall } from "../pictures.ts";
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

  /** A small preview of a picture on the web, so choosing one doesn't send the user's browser to other sites. */
  app.get("/api/pictures/preview", perUser("picture-preview", 120), async (request, reply) => {
    const parsed = z.object({ url: webLink }).safeParse(request.query);
    const preview = parsed.success ? await media.preview(parsed.data.url).catch(() => null) : null;
    if (!preview) return reply.status(404).send({ message: "No preview." });
    return reply.header("content-type", "image/jpeg").header("cache-control", "private, max-age=600").send(preview);
  });

  app.get("/api/pictures/search", perUser("picture-search", 20), async (request) => {
    const { q } = z.object({ q: z.string().trim().min(2, "Type at least 2 letters.").max(200) }).parse(request.query);
    return options.search.images(request.user.id, q);
  });
}
