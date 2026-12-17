import {
  CARD_SIZES, checkPost, PROBLEM_MESSAGES, type Draft, type Material, type Problem,
} from "@social/content";
import { and, asc, count, desc, eq, gte, isNotNull, isNull, or, schema, sql, type Db } from "@social/db";
import type { Card } from "@social/media";
import type { DraftSetup } from "./draft-settings.ts";
import type { PreferenceStore } from "./preferences.ts";

const { items, posts, sources } = schema;
type Post = typeof posts.$inferSelect;
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A problem the user can fix. The message is shown to them. */
export class PostRequestError extends Error {
  override name = "PostRequestError";
  readonly statusCode = 409;
}

export const toCard = ({ text, name, size, background, ink, accent }: NonNullable<Post["card"]>): Card => {
  const { width, height } = CARD_SIZES.find(({ id }) => id === size) ?? CARD_SIZES[0];
  return { text, name, background, ink, accent, width, height };
};

const toMaterial = (source: NonNullable<Post["source"]>): Material => ({
  ...source,
  publishedAt: source.publishedAt ? new Date(source.publishedAt) : null,
});

const toPublic = (post: Post) => ({
  id: post.id,
  status: post.status,
  writing: post.writing,
  error: post.error,
  source: post.source && { title: post.source.title, url: post.source.url },
  hooks: post.hooks,
  hook: post.hook,
  body: post.body,
  cardText: post.card?.text ?? null,
  problems: post.problems.map(({ kind, found }) =>
    [PROBLEM_MESSAGES[kind as Problem["kind"]], found].filter(Boolean).join(" "),
  ),
  writtenBy: post.writtenBy,
  createdAt: post.createdAt,
  updatedAt: post.updatedAt,
});

export type PublicPost = ReturnType<typeof toPublic>;

/** Every function a user can reach needs their ID, so no query can run without an owner. */
export function createPostStore(options: { db: Db; preferences: PreferenceStore; setup: DraftSetup }) {
  const { db, setup } = options;
  const owned = (userId: string, id: string) => and(eq(posts.id, id), eq(posts.userId, userId));

  const find = async (userId: string, id: string) =>
    (await db.select().from(posts).where(owned(userId, id)))[0] ?? null;

  /** Short items are left out, except articles, whose full text can still be opened. */
  const usable = (userId: string) =>
    and(
      eq(items.userId, userId),
      eq(items.blocked, false),
      eq(items.thin, false),
      eq(items.privacy, "public"),
      isNull(items.usedAt),
      or(eq(items.kind, "article"), gte(sql`length(${items.text})`, setup.limits.minSourceLength)),
    );

  /** One change to a user's queue of items at a time, so no item is picked twice. */
  const lockUser = (tx: Transaction, userId: string) =>
    tx.execute(sql`select 1 from users where id = ${userId} for update`);

  /** The newest usable item from each source in turn, so one busy feed can't fill the list. */
  async function pickItems(tx: Transaction, userId: string, amount: number, sourceId?: string) {
    const ranked = tx
      .select({
        id: items.id,
        publishedAt: items.publishedAt,
        turn: sql<number>`row_number() over (partition by ${items.sourceId} order by ${items.publishedAt} desc nulls last, ${items.id})`.as("turn"),
      })
      .from(items)
      .where(and(usable(userId), sourceId ? eq(items.sourceId, sourceId) : undefined))
      .as("ranked");
    const picked = await tx
      .select({ id: ranked.id })
      .from(ranked)
      .orderBy(asc(ranked.turn), sql`${ranked.publishedAt} desc nulls last`, asc(ranked.id))
      .limit(amount);
    for (const { id } of picked) {
      await tx.update(items).set({ usedAt: new Date() }).where(eq(items.id, id));
    }
    return picked.map(({ id }) => id);
  }

  async function checkRoom(tx: Transaction, userId: string, extra: number) {
    const [row] = await tx
      .select({ total: count() })
      .from(posts)
      .where(and(eq(posts.userId, userId), eq(posts.status, "draft")));
    if (row!.total + extra > setup.limits.maxOpen) {
      throw new PostRequestError(
        `You can have up to ${setup.limits.maxOpen} drafts waiting, and you have ${row!.total}. Delete some first.`,
      );
    }
  }

  return {
    find,

    async list(userId: string, { page, pageSize }: { page: number; pageSize: number }) {
      const rows = await db
        .select()
        .from(posts)
        .where(eq(posts.userId, userId))
        .orderBy(desc(posts.createdAt), asc(posts.id))
        .limit(pageSize + 1)
        .offset((page - 1) * pageSize);
      const [free] = await db
        .select({ total: count() })
        .from(items)
        .where(usable(userId));
      return {
        posts: rows.slice(0, pageSize).map(toPublic),
        hasMore: rows.length > pageSize,
        unusedItems: free!.total,
      };
    },

    /** Picks items and saves empty posts. The worker writes them. */
    async start(userId: string, input: { count: number; sourceId?: string }) {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        await checkRoom(tx, userId, input.count);
        const picked = await pickItems(tx, userId, input.count, input.sourceId);
        if (picked.length === 0) {
          throw new PostRequestError("There's nothing new to write about. Add a source, or wait for new items.");
        }
        const rows = await tx
          .insert(posts)
          .values(picked.map((itemId) => ({ userId, itemId, autoPicked: true })))
          .returning();
        return rows.map(toPublic);
      });
    },

    /** Writes about one item the user chose. Null if it isn't theirs. */
    async startFrom(userId: string, itemId: string) {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const [item] = await tx
          .update(items)
          .set({ usedAt: new Date() })
          .where(and(eq(items.id, itemId), eq(items.userId, userId), eq(items.privacy, "public")))
          .returning();
        if (!item) return null;
        if (item.blocked) throw new PostRequestError("You blocked this item. Unblock it first.");
        await checkRoom(tx, userId, 1);
        const [row] = await tx.insert(posts).values({ userId, itemId, autoPicked: false }).returning();
        return toPublic(row!);
      });
    },

    /** Saves the user's own changes, then checks the text again. */
    async edit(userId: string, id: string, changes: { hook?: string; body?: string; cardText?: string }) {
      const { values } = await options.preferences.get(userId);
      return db.transaction(async (tx) => {
        const [post] = await tx.select().from(posts).where(owned(userId, id)).for("update");
        if (!post) return null;
        if (post.writing === "writing") throw new PostRequestError("This draft is still being written.");
        if (!post.source || !post.card) throw new PostRequestError("This draft has no text yet. Try writing it again.");
        const text = {
          hook: changes.hook ?? post.hook,
          body: changes.body ?? post.body,
          cardText: changes.cardText ?? post.card.text,
        };
        const problems = checkPost(text, {
          material: toMaterial(post.source), preferences: values, settings: setup.content, now: new Date(),
        });
        const [row] = await tx
          .update(posts)
          .set({ hook: text.hook, body: text.body, card: { ...post.card, text: text.cardText }, problems })
          .where(owned(userId, id))
          .returning();
        return toPublic(row!);
      });
    },

    async rewrite(userId: string, id: string, note: string | null) {
      const [row] = await db
        .update(posts)
        .set({ writing: "writing", note, error: null })
        .where(and(owned(userId, id), sql`${posts.writing} <> 'writing'`))
        .returning();
      if (row) return toPublic(row);
      if (await find(userId, id)) throw new PostRequestError("This draft is still being written.");
      return null;
    },

    async remove(userId: string, id: string) {
      return db.transaction(async (tx) => {
        const [removed] = await tx.delete(posts).where(owned(userId, id)).returning();
        if (!removed) return false;
        // Nothing was written from this item, so it can be picked again.
        if (removed.itemId && !removed.body) {
          await tx.update(items).set({ usedAt: null }).where(eq(items.id, removed.itemId));
        }
        return true;
      });
    },

    // --- For the worker. ---

    async listUnwritten(max: number) {
      return db
        .select({ id: posts.id, userId: posts.userId })
        .from(posts)
        .where(eq(posts.writing, "writing"))
        .orderBy(asc(posts.createdAt))
        .limit(max);
    },

    async findItem(userId: string, itemId: string) {
      const [row] = await db
        .select({ item: items, options: sources.options })
        .from(items)
        .innerJoin(sources, eq(sources.id, items.sourceId))
        .where(and(eq(items.id, itemId), eq(items.userId, userId)));
      return row ? { ...row.item, mine: row.options.mine === true } : null;
    },

    async saveItemText(userId: string, itemId: string, text: string) {
      await db.update(items).set({ text }).where(and(eq(items.id, itemId), eq(items.userId, userId)));
    },

    /** Marks an item as unusable and gives the post another one. Null when none is left. */
    async swapItem(userId: string, post: Post) {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const [old] = await tx
          .update(items)
          .set({ thin: true, usedAt: null })
          .where(and(eq(items.id, post.itemId!), eq(items.userId, userId)))
          .returning({ sourceId: items.sourceId });
        // Another item from the same source first, as that may be what the user asked for.
        const [next] = old ? await pickItems(tx, userId, 1, old.sourceId) : [];
        if (!next) return null;
        const [row] = await tx
          .update(posts)
          .set({ itemId: next })
          .where(and(owned(userId, post.id), isNotNull(posts.itemId)))
          .returning();
        return row ?? null;
      });
    },

    async saveDraft(
      userId: string,
      id: string,
      draft: Draft,
      details: { source: NonNullable<Post["source"]>; card: NonNullable<Post["card"]>; writtenBy: string },
    ) {
      const { cardText: _, ...text } = draft;
      await db
        .update(posts)
        .set({ ...text, ...details, writing: "ready", error: null, note: null })
        .where(owned(userId, id));
    },

    async saveFailure(userId: string, id: string, error: string) {
      await db.update(posts).set({ writing: "failed", error }).where(owned(userId, id));
    },
  };
}

export type PostStore = ReturnType<typeof createPostStore>;
