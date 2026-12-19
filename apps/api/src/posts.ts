import {
  CARD_SIZES, checkPost, PROBLEM_MESSAGES, type Draft, type Material, type Problem,
} from "@social/content";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, ne, or, schema, sql, type Db } from "@social/db";
import type { Card } from "@social/media";
import type { DraftSetup } from "./draft-settings.ts";
import type { PreferenceStore } from "./preferences.ts";
import type { Schedule } from "./schedule.ts";

type Item = typeof schema.items.$inferSelect;

/** What a picture's frame shows as its address: the repo, or the article's site. */
function pictureLabel(type: string, address: string, url: string) {
  try {
    if (type === "github") return address.replace(/^https?:\/\//, "");
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}
const { items, posts, postTargets, sources } = schema;
type Post = typeof posts.$inferSelect;
type SourceMix = schema.SourceMix;
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Holds a picture chosen before the post is written. The writer replaces everything else. */
const BLANK_CARD: NonNullable<Post["card"]> = { text: "", name: "", size: "square", background: "#000000", ink: "#ffffff", accent: "#ffffff" };

/** A problem the user can fix. The message is shown to them. */
export class PostRequestError extends Error {
  override name = "PostRequestError";
  readonly statusCode = 409;
}

export const toCard = ({
  text, name, size, background, ink, accent, picture, pictureLabel, pictureOff, pictureStyle, pictureFocus,
}: NonNullable<Post["card"]>): Card => {
  const { width, height } = CARD_SIZES.find(({ id }) => id === size) ?? CARD_SIZES[0];
  return {
    text, name, background, ink, accent, width, height,
    ...(picture && !pictureOff && {
      picture, pictureLabel,
      // Only what differs from the defaults, so cards made before keep their files.
      ...(pictureStyle === "full" && { pictureStyle }),
      ...(pictureFocus && pictureFocus !== "top" && { pictureFocus }),
    }),
  };
};

/** A change the user makes to a post's picture. */
export interface PictureChange {
  /** A link, or the name of a kept screenshot or upload. Null shows the quote card instead. */
  picture?: string | null;
  label?: string;
  style?: "window" | "full";
  focus?: "top" | "center" | "bottom";
  /** Shows the picture again after the quote card was chosen. */
  show?: boolean;
}

const toMaterial = (source: NonNullable<Post["source"]>): Material => ({
  ...source,
  publishedAt: source.publishedAt ? new Date(source.publishedAt) : null,
});

export const toPublicPost = (post: Post) => ({
  id: post.id,
  status: post.status,
  version: post.version,
  publishAt: post.publishAt,
  writing: post.writing,
  error: post.error,
  source: post.source && { title: post.source.title, url: post.source.url },
  hooks: post.hooks,
  hook: post.hook,
  body: post.body,
  cardText: post.card?.text ?? null,
  /** Null when there's no picture of the project, true when it's shown, false when the user chose the quote card. */
  picture: post.card?.picture ? !post.card.pictureOff : null,
  pictureStyle: post.card?.pictureStyle ?? "window",
  pictureFocus: post.card?.pictureFocus ?? "top",
  pictureLabel: post.card?.pictureLabel ?? null,
  problems: post.problems.map(({ kind, found }) =>
    [PROBLEM_MESSAGES[kind as Problem["kind"]], found].filter(Boolean).join(" "),
  ),
  writtenBy: post.writtenBy,
  createdAt: post.createdAt,
  updatedAt: post.updatedAt,
});

const KINDS = ["github", "internet"] as const;
type SourceKind = (typeof KINDS)[number];
const isKind = (kind: SourceKind) => (kind === "github" ? eq(sources.type, "github") : ne(sources.type, "github"));

/** Which kind each new post should be about, so the mix stays right from one batch to the next. */
export function chooseKinds(amount: number, mix: SourceMix, free: Record<SourceKind, number>, recent: SourceKind[]) {
  const left = { ...free };
  const all = [...recent];
  const chosen: SourceKind[] = [];
  const round = mix.github + mix.internet;
  while (chosen.length < amount) {
    const last = round > 1 ? all.slice(-(round - 1)) : [];
    const owed = (kind: SourceKind) => mix[kind] - last.filter((one) => one === kind).length;
    const [next] = KINDS.filter((kind) => left[kind] > 0).sort((a, b) => owed(b) - owed(a) || mix[b] - mix[a]);
    if (!next) break;
    left[next]--;
    all.push(next);
    chosen.push(next);
  }
  return chosen;
}

export type Decision = "approved" | "skipped" | "reopen";
export type PublicPost = ReturnType<typeof toPublicPost>;

/** Every function a user can reach needs their ID, so no query can run without an owner. */
export function createPostStore(options: {
  db: Db;
  preferences: PreferenceStore;
  setup: DraftSetup;
  schedule: Pick<Schedule, "plan" | "release" | "checkIdle">;
}) {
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

  /** The pictures an item has of its own, and its website for a screenshot. Private repos only get the screenshot. */
  async function choicesFor(userId: string, itemId: string | null) {
    const item = itemId ? await findItem(userId, itemId) : null;
    if (!item || item.hints.private) return { pictures: [], website: item?.hints.website ?? null, label: item?.hints.label ?? null };
    const pictures = [
      ...item.hints.media.filter(({ kind }) => kind === "image"),
      ...(item.hints.images ?? []).map((url) => ({ url })),
    ].filter((picture, index, all) => all.findIndex(({ url }) => url === picture.url) === index);
    return { pictures, website: item.hints.website ?? null, label: item.hints.label ?? null };
  }

  /** One change to a user's queue of items at a time, so no item is picked twice. */
  const lockUser = (tx: Transaction, userId: string) =>
    tx.execute(sql`select 1 from users where id = ${userId} for update`);

  /** Usable items in the order they'd be written about: the newest from each source in turn. */
  async function nextItems(tx: Transaction, userId: string, amount: number, only: { sourceId?: string; kind?: SourceKind } = {}) {
    const ranked = tx
      .select({
        id: items.id,
        title: items.title,
        kind: items.kind,
        url: items.url,
        sourceId: items.sourceId,
        sourceName: sql<string>`${sources.name}`.as("source_name"),
        publishedAt: items.publishedAt,
        turn: sql<number>`row_number() over (partition by ${items.sourceId} order by ${items.publishedAt} desc nulls last, ${items.id})`.as("turn"),
        // A source that hasn't had a turn for a while goes first, or a busy one would win every time.
        lastTurn: sql<Date | null>`(select max(used.used_at) from items used where used.source_id = ${items.sourceId})`.as("last_turn"),
      })
      .from(items)
      .innerJoin(sources, eq(sources.id, items.sourceId))
      .where(and(usable(userId), only.sourceId ? eq(items.sourceId, only.sourceId) : undefined, only.kind ? isKind(only.kind) : undefined))
      .as("ranked");
    return tx
      .select({
        id: ranked.id, title: ranked.title, kind: ranked.kind, url: ranked.url,
        sourceId: ranked.sourceId, sourceName: ranked.sourceName, publishedAt: ranked.publishedAt,
      })
      .from(ranked)
      .orderBy(asc(ranked.turn), sql`${ranked.lastTurn} asc nulls first`, sql`${ranked.publishedAt} desc nulls last`, asc(ranked.id))
      .limit(amount);
  }

  /** The newest usable item from each source in turn, so one busy feed can't fill the list. */
  async function pickItems(tx: Transaction, userId: string, amount: number, only: { sourceId?: string; kind?: SourceKind } = {}) {
    if (amount <= 0) return [];
    const picked = await nextItems(tx, userId, amount, only);
    for (const { id } of picked) {
      await tx.update(items).set({ usedAt: new Date() }).where(eq(items.id, id));
    }
    return picked.map(({ id }) => id);
  }

  /** Follows the user's mix of GitHub and internet. If one kind runs out, the other fills in. */
  async function pickMixed(tx: Transaction, userId: string, amount: number, mix: SourceMix) {
    const free = { github: 0, internet: 0 };
    for (const kind of KINDS) {
      const [row] = await tx.select({ total: count() }).from(items).innerJoin(sources, eq(sources.id, items.sourceId)).where(and(usable(userId), isKind(kind)));
      free[kind] = mix[kind] > 0 ? row!.total : 0;
    }
    // Looking back one round is enough to continue the pattern where the last batch stopped.
    const recent = await tx
      .select({ type: sources.type })
      .from(posts)
      .innerJoin(items, eq(items.id, posts.itemId))
      .innerJoin(sources, eq(sources.id, items.sourceId))
      .where(and(eq(posts.userId, userId), ne(posts.status, "skipped")))
      .orderBy(desc(posts.createdAt), asc(posts.id))
      .limit(Math.max(1, mix.github + mix.internet - 1));
    const chosen = chooseKinds(amount, mix, free, recent.map(({ type }) => (type === "github" ? "github" : "internet")).reverse());
    const picked: string[] = [];
    for (const kind of KINDS) picked.push(...(await pickItems(tx, userId, chosen.filter((one) => one === kind).length, { kind })));
    return picked;
  }

  async function checkRoom(tx: Transaction, userId: string, extra: number) {
    const [row] = await tx
      .select({ total: count() })
      .from(posts)
      .where(and(eq(posts.userId, userId), inArray(posts.status, ["draft", "awaiting_approval"])));
    if (row!.total + extra > setup.limits.maxOpen) {
      throw new PostRequestError(
        `You can have up to ${setup.limits.maxOpen} drafts waiting, and you have ${row!.total}. Approve, skip or delete some first.`,
      );
    }
  }

  /** An item with its source's details, for writing about it and finding its picture. */
  async function findItem(userId: string, itemId: string) {
    const [row] = await db
      .select({ item: items, options: sources.options, address: sources.address, type: sources.type })
      .from(items)
      .innerJoin(sources, eq(sources.id, items.sourceId))
      .where(and(eq(items.id, itemId), eq(items.userId, userId)));
    if (!row) return null;
    const { mine, private: isPrivate, website, images } = row.options;
    return {
      ...row.item, mine: mine === true, private: isPrivate === true,
      hints: { website, images, media: row.item.media, private: isPrivate, label: pictureLabel(row.type, row.address, row.item.url) },
    };
  }

  /** Approved and skipped posts are locked until they're reopened. */
  function checkOpen(post: Post) {
    if (post.writing === "writing") throw new PostRequestError("This draft is still being written.");
    if (post.status === "approved") throw new PostRequestError("This post is approved. Undo that before changing it.");
    if (post.status === "skipped") throw new PostRequestError("This post was skipped. Bring it back before changing it.");
  }

  return {
    find,

    async list(
      userId: string,
      { page, pageSize, status }: { page: number; pageSize: number; status?: Post["status"] },
    ) {
      const rows = await db
        .select()
        .from(posts)
        .where(and(eq(posts.userId, userId), status ? eq(posts.status, status) : undefined))
        // Newest batch first; a batch made together stays in the order it was asked for.
        .orderBy(desc(sql`date_trunc('second', ${posts.createdAt})`), asc(posts.createdAt), asc(posts.id))
        .limit(pageSize + 1)
        .offset((page - 1) * pageSize);
      const [free] = await db
        .select({ total: count() })
        .from(items)
        .where(usable(userId));
      return {
        posts: rows.slice(0, pageSize).map(toPublicPost),
        hasMore: rows.length > pageSize,
        unusedItems: free!.total,
      };
    },

    /** Every post that isn't decided yet. The ones waiting for approval come first, in the order they'd go out. */
    async listOpen(userId: string) {
      return db
        .select()
        .from(posts)
        .where(and(eq(posts.userId, userId), inArray(posts.status, ["draft", "awaiting_approval"])))
        .orderBy(desc(posts.status), asc(posts.createdAt), asc(posts.id));
    },

    /** Removes drafts we started but couldn't write, so other items get a turn. Their items can be picked again. */
    async clearFailed(userId: string) {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const removed = await tx
          .delete(posts)
          .where(and(eq(posts.userId, userId), eq(posts.status, "draft"), eq(posts.writing, "failed"), eq(posts.autoPicked, true)))
          .returning({ itemId: posts.itemId });
        const ids = removed.flatMap(({ itemId }) => itemId ?? []);
        if (ids.length > 0) await tx.update(items).set({ usedAt: null }).where(and(eq(items.userId, userId), inArray(items.id, ids)));
        return removed.length;
      });
    },

    /** Posts waiting for approval, oldest first. */
    async listWaiting(userId: string) {
      return db
        .select()
        .from(posts)
        .where(and(eq(posts.userId, userId), eq(posts.status, "awaiting_approval")))
        .orderBy(asc(posts.createdAt), asc(posts.id));
    },

    /** Picks items and saves empty posts. The worker writes them. */
    async start(userId: string, input: { count: number; sourceId?: string; reviewId?: string; mix?: SourceMix; notes?: string[] }) {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        await checkRoom(tx, userId, input.count);
        const picked = input.mix
          ? await pickMixed(tx, userId, input.count, input.mix)
          : await pickItems(tx, userId, input.count, { sourceId: input.sourceId });
        if (picked.length === 0) {
          throw new PostRequestError("There's nothing new to write about. Add a source, or wait for new items.");
        }
        // A millisecond apart, so they're listed, and go out, in the order they were asked for.
        const start = Date.now();
        const rows = await tx
          .insert(posts)
          .values(
            picked.map((itemId, index) => ({
              userId, itemId, autoPicked: true, reviewId: input.reviewId,
              note: input.notes?.[index] || null,
              createdAt: new Date(start + index),
            })),
          )
          .returning();
        return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map(toPublicPost);
      });
    },

    /** What the next posts would be about, without using anything up. */
    async topics(userId: string, { sourceId, limit }: { sourceId?: string; limit: number }) {
      return db.transaction(async (tx) => nextItems(tx, userId, limit, { sourceId }));
    },

    /**
     * Writes about the items the user chose, in that order, each with its own instructions.
     * Nothing is started when one of them can't be used.
     */
    async startChosen(
      userId: string,
      chosen: { itemId: string; note?: string; picture?: string; pictureStyle?: "window" | "full"; pictureLabel?: string }[],
    ) {
      if (new Set(chosen.map(({ itemId }) => itemId)).size !== chosen.length) {
        throw new PostRequestError("Each post needs a different topic.");
      }
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        await checkRoom(tx, userId, chosen.length);
        const start = Date.now();
        const rows = [];
        for (const [index, { itemId, note, picture, pictureStyle, pictureLabel }] of chosen.entries()) {
          const [item] = await tx
            .update(items)
            .set({ usedAt: new Date() })
            .where(and(eq(items.id, itemId), usable(userId)))
            .returning({ id: items.id });
          if (!item) throw new PostRequestError("One of those topics was just used or removed. Pick another one.");
          const [row] = await tx
            .insert(posts)
            .values({
              userId, itemId, autoPicked: false, note: note || null, createdAt: new Date(start + index),
              // The picture is chosen before the words: the writer keeps it and fills in the rest.
              ...(picture && { card: { ...BLANK_CARD, ...(picture === "none" ? { pictureOff: true } : { picture, pictureStyle, ...(pictureLabel && { pictureLabel }) }) } }),
            })
            .returning();
          rows.push(row!);
        }
        return rows.map(toPublicPost);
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
        return toPublicPost(row!);
      });
    },

    /** Changes the picture, or how it's shown. The words stay as they are. */
    async setPicture(userId: string, id: string, change: PictureChange) {
      return db.transaction(async (tx) => {
        const [post] = await tx.select().from(posts).where(owned(userId, id)).for("update");
        if (!post) return null;
        checkOpen(post);
        if (!post.card) throw new PostRequestError("This draft has no card yet. Try writing it again.");
        const card = { ...post.card };
        if (change.picture === null) card.pictureOff = true;
        if (change.show && card.picture) card.pictureOff = false;
        if (change.picture) Object.assign(card, { picture: change.picture, pictureOff: false });
        if (change.label !== undefined) card.pictureLabel = change.label || undefined;
        if (change.style) card.pictureStyle = change.style;
        if (change.focus) card.pictureFocus = change.focus;
        const [row] = await tx.update(posts).set({ card, version: post.version + 1 }).where(eq(posts.id, post.id)).returning();
        return toPublicPost(row!);
      });
    },

    /** Pictures the post's source offers, as links, and its website for a fresh screenshot. */
    async pictureChoices(userId: string, id: string) {
      const post = await find(userId, id);
      if (!post) return null;
      return choicesFor(userId, post.itemId);
    },

    /** The pictures a topic has of its own, before a post is made from it. Null if it isn't the user's. */
    async topicPictures(userId: string, itemId: string) {
      const [item] = await db.select({ id: items.id }).from(items).where(and(eq(items.id, itemId), eq(items.userId, userId)));
      return item ? choicesFor(userId, item.id) : null;
    },

    /** Saves the user's own changes, then checks the text again. */
    /** Saves the user's own changes, then checks the text again. */
    async edit(userId: string, id: string, changes: { hook?: string; body?: string; cardText?: string; picture?: boolean }) {
      const { values } = await options.preferences.get(userId);
      return db.transaction(async (tx) => {
        const [post] = await tx.select().from(posts).where(owned(userId, id)).for("update");
        if (!post) return null;
        checkOpen(post);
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
          .set({
            hook: text.hook, body: text.body, problems, version: post.version + 1, error: null,
            card: {
              ...post.card, text: text.cardText,
              ...(changes.picture !== undefined && { pictureOff: !changes.picture }),
            },
          })
          .where(owned(userId, id))
          .returning();
        return toPublicPost(row!);
      });
    },

    async rewrite(userId: string, id: string, note: string | null, { tellTelegram = false } = {}) {
      return db.transaction(async (tx) => {
        const [post] = await tx.select().from(posts).where(owned(userId, id)).for("update");
        if (!post) return null;
        checkOpen(post);
        const [row] = await tx
          .update(posts)
          .set({ writing: "writing", note, error: null, tellTelegram })
          .where(owned(userId, id))
          .returning();
        return toPublicPost(row!);
      });
    },

    /**
     * Approves, skips or reopens posts. Each one is only changed if the user
     * saw its latest version, so text that changed meanwhile is never approved.
     */
    async decide(userId: string, decision: Decision, seen: { id: string; version: number }[]) {
      return db.transaction(async (tx) => {
        // Always the user first and then their posts, so this can't get stuck with the worker.
        await lockUser(tx, userId);
        const done: string[] = [];
        let changed = 0;
        // In a fixed order, so two requests can't wait for each other.
        for (const { id, version } of [...seen].sort((a, b) => a.id.localeCompare(b.id))) {
          const [post] = await tx.select().from(posts).where(owned(userId, id)).for("update");
          if (!post || post.version !== version || post.writing === "writing" || (decision === "approved" && post.writing !== "ready")) {
            changed++;
            continue;
          }
          if (post.status === "approved" && decision !== "approved") await options.schedule.release(tx, id);
          await tx
            .update(posts)
            .set({
              status: decision === "reopen" ? (post.reviewId ? "awaiting_approval" : "draft") : decision,
              approvedAt: decision === "approved" ? (post.approvedAt ?? new Date()) : null,
            })
            .where(owned(userId, id));
          done.push(id);
        }
        if (decision === "approved" && done.length > 0) await options.schedule.plan(tx, userId);
        const rows = done.length > 0 ? await tx.select().from(posts).where(inArray(posts.id, done)) : [];
        return { done: rows.map(toPublicPost), changed };
      });
    },

    async remove(userId: string, id: string) {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        await options.schedule.checkIdle(tx, userId, id);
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

    /**
     * The cards of posts not yet published everywhere they're going: their files must stay.
     * Skipped posts, and posts published on every account, need nothing kept.
     */
    async cardsInUse() {
      const rows = await db
        .select({ card: posts.card })
        .from(posts)
        .where(
          and(
            isNotNull(posts.card),
            ne(posts.status, "skipped"),
            sql`(not exists (select 1 from ${postTargets} t where t.post_id = ${posts.id})
              or exists (select 1 from ${postTargets} t where t.post_id = ${posts.id} and t.status <> 'published'))`,
          ),
        );
      return rows.map(({ card }) => card!);
    },

    async listUnwritten(max: number) {
      return db
        .select({ id: posts.id, userId: posts.userId })
        .from(posts)
        .where(eq(posts.writing, "writing"))
        .orderBy(asc(posts.createdAt))
        .limit(max);
    },

    findItem,

    async saveItemText(userId: string, itemId: string, text: string, extra: { brief?: string; media?: Item["media"] } = {}) {
      await db
        .update(items)
        .set({ text, brief: extra.brief ?? null, ...(extra.media?.length && { media: extra.media }) })
        .where(and(eq(items.id, itemId), eq(items.userId, userId)));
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
        const [next] = old ? await pickItems(tx, userId, 1, { sourceId: old.sourceId }) : [];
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
        .set({ ...text, ...details, writing: "ready", error: null, note: null, version: sql`${posts.version} + 1` })
        .where(owned(userId, id));
    },

    /** If a rewrite fails, the old text stays and can still be approved. */
    async saveFailure(userId: string, id: string, error: string) {
      await db
        .update(posts)
        .set({ writing: sql`case when ${posts.body} = '' then 'failed' else 'ready' end::writing_state`, error, note: null })
        .where(owned(userId, id));
    },

    /** Rewrites asked for in Telegram that are done. Each one is only given out once. */
    async takeRewritten() {
      return db
        .update(posts)
        .set({ tellTelegram: false })
        .where(and(eq(posts.tellTelegram, true), ne(posts.writing, "writing"), ne(posts.body, "")))
        .returning();
    },
  };
}

export type PostStore = ReturnType<typeof createPostStore>;
