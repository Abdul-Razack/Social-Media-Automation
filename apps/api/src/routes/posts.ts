import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ConnectionStore } from "../connections.ts";
import type { DraftSetup } from "../draft-settings.ts";
import type { MediaLinks } from "../media-links.ts";
import { toCard, type PostStore } from "../posts.ts";
import type { PreferenceStore } from "../preferences.ts";

const PAGE_SIZE = 20;
const idParams = z.object({ id: z.uuid() });
const pageQuery = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) });
const listQuery = pageQuery.extend({
  status: z.enum(["draft", "awaiting_approval", "approved", "skipped"]).optional(),
});

const editBody = z.object({
  hook: z.string().trim().max(1000, "That opening line is too long.").optional(),
  body: z.string().trim().min(1, "The post can't be empty.").max(20_000, "That post is too long.").optional(),
  cardText: z.string().trim().min(1, "Type something for the card.").max(200, "Use 200 characters or fewer.").optional(),
  /** Show the project's picture, or the quote card instead. */
  picture: z.boolean().optional(),
});
const rewriteBody = z.object({ note: z.string().trim().max(500, "Use 500 characters or fewer.").optional() });

/** Each draft uses the user's AI key, so it's limited per user. */
const perUserLimit = (max: number) => ({
  config: {
    rateLimit: {
      max,
      timeWindow: "1 minute",
      // Runs after the login check, when the user is known.
      hook: "preHandler" as const,
      keyGenerator: (request: FastifyRequest) => `${request.routeOptions.url}:${request.user.id}`,
    },
  },
});

/** Sends a file, or the part of it a video player asks for. Safari plays nothing without that. */
async function sendFile(request: FastifyRequest, reply: FastifyReply, path: string, type: string) {
  const { size } = await stat(path);
  // The address changes with the content, so the browser can keep it.
  reply.type(type).header("cache-control", "private, max-age=86400").header("accept-ranges", "bytes");
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
  if (!range || (!range[1] && !range[2])) {
    return reply.header("content-length", size).send(createReadStream(path));
  }
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) return reply.status(416).header("content-range", `bytes */${size}`).send();
  return reply
    .status(206)
    .header("content-range", `bytes ${start}-${end}/${size}`)
    .header("content-length", end - start + 1)
    .send(createReadStream(path, { start, end }));
}

/** For platforms that fetch an image themselves. No login, but only with a short-lived key we made. */
export function mediaRoute(app: FastifyInstance, { store, setup, links }: { store: PostStore; setup: DraftSetup; links: MediaLinks }) {
  app.get("/api/media/card.jpg", async (request, reply) => {
    const { key } = z.object({ key: z.string().max(2000).default("") }).catch({ key: "" }).parse(request.query);
    const found = links.read(key);
    const post = found && (await store.find(found.userId, found.postId));
    if (!post?.card) return reply.status(404).send({ message: "That file isn't available." });
    return sendFile(request, reply, await setup.media.card(toCard(post.card)), "image/jpeg");
  });
}

/** What the next posts could be about: up to 60, from one source or all. */
const topicsQuery = z.object({
  sourceId: z.uuid().optional().catch(undefined),
  limit: z.coerce.number().int().min(1).max(60).catch(30),
});

/** `size=small` is for lists; anything else gets the full card. */
const cardQuery = z.object({ size: z.enum(["small"]).optional() }).catch({});

/** Registered behind the login check in app.ts. */
export function postRoutes(
  app: FastifyInstance,
  options: {
    store: PostStore;
    preferences: PreferenceStore;
    connections: ConnectionStore;
    setup: DraftSetup;
    queue: (posts: { id: string; userId: string }[]) => Promise<void>;
  },
) {
  const { store, preferences, setup } = options;
  const { maxBatch } = setup.limits;
  const countMessage = `Ask for 1 to ${maxBatch} drafts at a time.`;
  const note = z.string().trim().max(500, "Use 500 characters or fewer.");
  const startBody = z.union([
    z.object({ itemId: z.uuid() }),
    z.object({
      chosen: z
        .array(
          z.object({
            itemId: z.uuid(),
            note: note.optional(),
            /** "none" for the quote card, a picture uploaded first, or a link to one. Left out, one is found. */
            picture: z
              .union([
                z.literal("none"),
                z.string().regex(/^pic-[a-f\d]{64}\.jpg$/, "Upload the picture again."),
                z.string().max(2000).regex(/^https:\/\/\S+$/i, "Use a picture link that starts with https://"),
              ])
              .optional(),
            pictureStyle: z.enum(["window", "full"]).optional(),
            /** For the browser frame's address bar, with a website screenshot. */
            pictureLabel: z.string().trim().max(60).optional(),
          }),
        )
        .min(1, countMessage)
        .max(maxBatch, countMessage),
    }),
    z.object({
      count: z.number(countMessage).int(countMessage).min(1, countMessage).max(maxBatch, countMessage),
      sourceId: z.uuid().optional(),
      /** What each draft should be like, in order: the first note is for the first draft. */
      notes: z.array(note).max(maxBatch).optional(),
    }),
  ], countMessage);

  // Same answer for "not yours" and "doesn't exist", so IDs can't be probed.
  const notFound = (reply: FastifyReply, thing = "draft") =>
    reply.status(404).send({ message: `That ${thing} no longer exists.` });
  const readId = (request: FastifyRequest) => idParams.safeParse(request.params).data?.id;

  async function hasKey(userId: string) {
    return (await options.connections.list(userId)).some((connection) => connection.type === "ai");
  }
  const needsKey = (reply: FastifyReply) => reply.status(409).send({ message: "Add an AI key first." });

  /** If the queue is down, the worker still finds the post within a minute. */
  async function enqueue(request: FastifyRequest, posts: { id: string }[]) {
    await options
      .queue(posts.map(({ id }) => ({ id, userId: request.user.id })))
      .catch((error) => request.log.error({ err: error }, "Could not queue a draft"));
  }

  app.get("/api/preferences", async (request) => ({
    ...(await preferences.get(request.user.id)),
    limits: setup.preferenceLimits,
  }));

  app.put("/api/preferences", async (request) => ({
    values: await preferences.save(request.user.id, request.body),
  }));

  app.get("/api/posts", async (request) => {
    const { page, status } = listQuery.parse(request.query);
    return { ...(await store.list(request.user.id, { page, status, pageSize: PAGE_SIZE })), maxBatch };
  });

  app.post("/api/posts", perUserLimit(10), async (request, reply) => {
    const input = startBody.parse(request.body);
    if (!(await hasKey(request.user.id))) return needsKey(reply);
    if ("itemId" in input) {
      const post = await store.startFrom(request.user.id, input.itemId);
      if (!post) return notFound(reply, "item");
      await enqueue(request, [post]);
      return reply.status(201).send({ posts: [post] });
    }
    if ("chosen" in input) {
      for (const { picture } of input.chosen) {
        if (!picture || picture === "none") continue;
        if (picture.startsWith("https://")) {
          if (!(await setup.media.canShow(picture))) {
            return reply.status(422).send({ message: "One of the pictures you picked can't be opened any more. Pick another one." });
          }
        } else if (!(await setup.media.hasPicture(picture))) {
          return reply.status(422).send({ message: "A picture you uploaded has expired. Upload it again." });
        }
      }
      const posts = await store.startChosen(request.user.id, input.chosen);
      await enqueue(request, posts);
      return reply.status(201).send({ posts });
    }
    const posts = await store.start(request.user.id, input);
    await enqueue(request, posts);
    return reply.status(201).send({ posts });
  });

  app.get("/api/posts/topics", async (request) => {
    const { sourceId, limit } = topicsQuery.parse(request.query);
    return { topics: await store.topics(request.user.id, { sourceId, limit }) };
  });

  app.patch("/api/posts/:id", async (request, reply) => {
    const id = readId(request);
    const post = id && (await store.edit(request.user.id, id, editBody.parse(request.body)));
    return post ? { post } : notFound(reply);
  });

  app.post("/api/posts/:id/rewrite", perUserLimit(10), async (request, reply) => {
    const id = readId(request);
    const { note } = rewriteBody.parse(request.body);
    if (!(await hasKey(request.user.id))) return needsKey(reply);
    const post = id && (await store.rewrite(request.user.id, id, note || null));
    if (!post) return notFound(reply);
    await enqueue(request, [post]);
    return { post };
  });

  app.delete("/api/posts/:id", async (request, reply) => {
    const id = readId(request);
    if (!id || !(await store.remove(request.user.id, id))) return notFound(reply);
    return reply.status(204).send();
  });

  async function findCard(request: FastifyRequest) {
    const id = readId(request);
    const post = id ? await store.find(request.user.id, id) : null;
    return post?.card ? toCard(post.card) : null;
  }

  app.get("/api/posts/:id/card.jpg", async (request, reply) => {
    const card = await findCard(request);
    if (!card) return notFound(reply);
    const { size } = cardQuery.parse(request.query);
    return sendFile(request, reply, await (size === "small" ? setup.media.smallCard(card) : setup.media.card(card)), "image/jpeg");
  });

  app.get("/api/posts/:id/video.mp4", async (request, reply) => {
    const card = await findCard(request);
    return card ? sendFile(request, reply, await setup.media.video(card), "video/mp4") : notFound(reply);
  });
}
