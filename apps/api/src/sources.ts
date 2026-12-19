import {
  and, asc, count, desc, eq, inArray, isNull, lte, ne, schema, sql, type Db,
} from "@social/db";
import {
  SOURCE_ERROR_MESSAGES,
  SourceError,
  type ReadAnySource,
  type SourceErrorKind,
  type SourceItem,
  type SourceResult,
  type SourceType,
} from "@social/sources";
import type { SourceLimits } from "./source-settings.ts";

const { items, sources } = schema;
type Source = typeof sources.$inferSelect;
type Options = Source["options"];
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

const HOUR = 3_600_000;
const MAX_ADDRESS_LENGTH = 2000;
const EXCERPT_LENGTH = 280;

/** A problem the user can fix. The message is shown to them. */
export class SourceRequestError extends Error {
  override name = "SourceRequestError";
  constructor(message: string, readonly statusCode: number) {
    super(message);
  }
}

const itemColumns = {
  id: items.id,
  sourceId: items.sourceId,
  kind: items.kind,
  title: items.title,
  excerpt: sql<string>`left(${items.text}, ${EXCERPT_LENGTH})`,
  url: items.url,
  publishedAt: items.publishedAt,
  blocked: items.blocked,
  usedAt: items.usedAt,
};

const toPublic = (source: Source, itemCount: number) => ({
  id: source.id,
  type: source.type,
  address: source.address,
  name: source.name,
  ...source.options,
  active: source.active,
  problem: source.lastError
    ? (SOURCE_ERROR_MESSAGES[source.lastError as SourceErrorKind] ?? SOURCE_ERROR_MESSAGES.unavailable)
    : null,
  lastFetchedAt: source.lastFetchedAt,
  itemCount,
});

export interface SourceChanges {
  name?: string;
  active?: boolean;
  /** Null removes the filter. */
  author?: string | null;
  mine?: boolean;
  maxAgeDays?: number;
  refreshHours?: number;
}

/** Every function a user can reach needs their ID, so no query can run without an owner. */
export function createSourceStore({
  db,
  read,
  limits,
  githubToken,
}: {
  db: Db;
  read: ReadAnySource;
  limits: SourceLimits;
  /** The user's own GitHub token, if they saved one. Without it the server's token is used. */
  githubToken?: (userId: string) => Promise<string | undefined>;
}) {
  const owned = (userId: string, id: string) => and(eq(sources.id, id), eq(sources.userId, userId));

  const find = async (userId: string, id: string) =>
    (await db.select().from(sources).where(owned(userId, id)))[0] ?? null;

  const readNow = async (userId: string, type: string, address: string, options: Options) =>
    read(
      type as SourceType,
      { address, author: options.author, maxAgeDays: options.maxAgeDays },
      {
        signal: AbortSignal.timeout(limits.readTimeoutMs),
        githubToken: type === "github" ? await githubToken?.(userId) : undefined,
      },
    );

  /** What a repo is like is learned on each read, as its owner can change it: private or not, its website, its pictures. */
  function withRepoDetails(options: Options, result: Pick<SourceResult, "private" | "website" | "images"> | undefined): Options {
    const { private: _, website: __, images: ___, ...rest } = options;
    return {
      ...rest,
      ...(result?.private && { private: true }),
      ...(result?.website && { website: result.website }),
      ...(result?.images?.length && { images: result.images }),
    };
  }

  const nextFetch = (options: Options) => new Date(Date.now() + options.refreshHours * HOUR);

  /** A short outage is worth another try before the next normal read. */
  function nextAfterFailure(options: Options, kind: SourceErrorKind) {
    const normal = nextFetch(options);
    if (kind !== "unavailable" && kind !== "rate_limited") return normal;
    const soon = new Date(Date.now() + limits.retryMinutes * 60_000);
    return soon < normal ? soon : normal;
  }

  async function saveItems(tx: Transaction, source: Pick<Source, "id" | "userId">, found: SourceItem[]) {
    if (found.length === 0) return;
    // The same article can arrive through two sources. Keep the first one.
    const elsewhere = await tx
      .select({ url: items.url })
      .from(items)
      .where(
        and(
          eq(items.userId, source.userId),
          ne(items.sourceId, source.id),
          inArray(items.url, found.map((item) => item.url)),
        ),
      );
    const known = new Set(elsewhere.map((item) => item.url));
    const fresh = found.filter((item) => !known.has(item.url));
    if (fresh.length === 0) return;
    await tx
      .insert(items)
      .values(fresh.map((item) => ({ ...item, sourceId: source.id, userId: source.userId })))
      .onConflictDoUpdate({
        target: [items.sourceId, items.externalId],
        set: {
          title: sql`excluded.title`,
          text: sql`excluded.text`,
          url: sql`excluded.url`,
          publishedAt: sql`excluded.published_at`,
          media: sql`excluded.media`,
          brief: sql`excluded.brief`,
          // New text can make a short item worth writing about.
          thin: sql`${items.thin} and ${items.text} = excluded.text`,
          updatedAt: sql`now()`,
        },
        // A draft was checked against this text, so it must stay as it was.
        setWhere: isNull(items.usedAt),
      });
  }

  const countItems = async (sourceId: string) =>
    (await db.select({ total: count() }).from(items).where(eq(items.sourceId, sourceId)))[0]!.total;

  /** Locks the source, so it can't change or disappear while items are saved. */
  const lock = async (tx: Transaction, userId: string, id: string) =>
    (await tx.select().from(sources).where(owned(userId, id)).for("update"))[0] ?? null;

  /** Reads a source again. A failure is saved on the source, not thrown. */
  async function refresh(userId: string, id: string) {
    const source = await find(userId, id);
    if (!source) return null;
    let found: SourceItem[] = [];
    let result: SourceResult | undefined;
    let problem: SourceErrorKind | null = null;
    try {
      result = await readNow(userId, source.type, source.address, source.options);
      found = result.items;
    } catch (error) {
      if (!(error instanceof SourceError)) throw error;
      problem = error.kind;
    }
    const updated = await db.transaction(async (tx) => {
      const current = await lock(tx, userId, id);
      if (!current) return null;
      // The settings changed while this was being read, so what it found is out of date.
      const changed =
        current.options.author !== source.options.author ||
        current.options.maxAgeDays !== source.options.maxAgeDays;
      if (changed) return current;
      await saveItems(tx, current, found);
      const [row] = await tx
        .update(sources)
        .set(
          problem
            ? { lastError: problem, nextFetchAt: nextAfterFailure(current.options, problem) }
            : {
                options: withRepoDetails(current.options, result),
                lastError: null,
                lastFetchedAt: new Date(),
                nextFetchAt: nextFetch(current.options),
              },
        )
        .where(owned(userId, id))
        .returning();
      return row!;
    });
    return updated && toPublic(updated, await countItems(id));
  }

  async function checkRoom(database: Pick<Db, "select">, userId: string) {
    const [row] = await database.select({ total: count() }).from(sources).where(eq(sources.userId, userId));
    if (row!.total >= limits.maxSources) {
      throw new SourceRequestError(
        `You can have up to ${limits.maxSources} sources. Delete one to add another.`,
        409,
      );
    }
  }

  return {
    async list(userId: string) {
      const rows = await db
        .select({ source: sources, itemCount: count(items.id) })
        .from(sources)
        .leftJoin(items, eq(items.sourceId, sources.id))
        .where(eq(sources.userId, userId))
        .groupBy(sources.id)
        .orderBy(asc(sources.createdAt));
      return rows.map(({ source, itemCount }) => toPublic(source, itemCount));
    },

    /**
     * Reads the source first, so only ones that work are saved. Throws SourceError when it can't.
     * With reuse, a source that's already there is given back instead of refused.
     */
    async add(
      userId: string,
      input: { type: SourceType; address: string; author?: string; mine?: boolean; maxAgeDays?: number; refreshHours?: number },
      { reuse = false }: { reuse?: boolean } = {},
    ) {
      const existing = async (address: string) =>
        (await db.select().from(sources).where(and(eq(sources.userId, userId), eq(sources.type, input.type), eq(sources.address, address))))[0];
      if (reuse) {
        const known = await existing(input.address);
        if (known) return { ...toPublic(known, await countItems(known.id)), existed: true };
      }
      await checkRoom(db, userId);
      const options: Options = {
        ...(input.type === "github" && input.author && { author: input.author }),
        ...(input.mine && { mine: true }),
        maxAgeDays: input.maxAgeDays ?? limits.maxAgeDays.default,
        refreshHours: input.refreshHours ?? limits.refreshHours.default,
      };
      const result = await readNow(userId, input.type, input.address, options);
      if (result.address.length > MAX_ADDRESS_LENGTH) throw new SourceError("bad_address");

      const created = await db.transaction(async (tx) => {
        // One at a time per user, so two tabs can't go past the limit together.
        await tx.execute(sql`select 1 from users where id = ${userId} for update`);
        await checkRoom(tx, userId);
        const [row] = await tx
          .insert(sources)
          .values({
            userId,
            type: input.type,
            address: result.address,
            name: result.name,
            options: withRepoDetails(options, result),
            lastFetchedAt: new Date(),
            nextFetchAt: nextFetch(options),
          })
          .onConflictDoNothing()
          .returning();
        if (!row) return null;
        await saveItems(tx, row, result.items);
        return row;
      });
      if (!created) {
        const known = reuse && (await existing(result.address));
        if (!known) throw new SourceRequestError("You've already added this source.", 409);
        return { ...toPublic(known, await countItems(known.id)), existed: true };
      }
      return toPublic(created, await countItems(created.id));
    },

    refresh,

    /** Changing what a source collects reads it again and replaces what hasn't been used yet. */
    async update(userId: string, id: string, changes: SourceChanges) {
      const source = await find(userId, id);
      if (!source) return null;
      let options: Options = {
        maxAgeDays: changes.maxAgeDays ?? source.options.maxAgeDays,
        refreshHours: changes.refreshHours ?? source.options.refreshHours,
      };
      if (changes.mine ?? source.options.mine) options.mine = true;
      options = withRepoDetails(options, source.options);
      const author = changes.author === undefined ? source.options.author : changes.author;
      if (source.type === "github" && author) options.author = author;

      const collectsDifferently =
        options.author !== source.options.author || options.maxAgeDays !== source.options.maxAgeDays;
      const result = collectsDifferently ? await readNow(userId, source.type, source.address, options) : null;
      if (result) options = withRepoDetails(options, result);

      const updated = await db.transaction(async (tx) => {
        if (!(await lock(tx, userId, id))) return null;
        if (result) {
          await tx
            .delete(items)
            .where(and(eq(items.sourceId, id), isNull(items.usedAt), eq(items.blocked, false)));
          await saveItems(tx, source, result.items);
        }
        const resumed = changes.active === true && !source.active;
        const [row] = await tx
          .update(sources)
          .set({
            options,
            ...(changes.name !== undefined && { name: changes.name }),
            ...(changes.active !== undefined && { active: changes.active }),
            ...(result && { lastError: null, lastFetchedAt: new Date() }),
            ...((result || changes.refreshHours !== undefined) && { nextFetchAt: nextFetch(options) }),
            // Catch up on what was missed while it was paused.
            ...(resumed && !result && { nextFetchAt: new Date() }),
          })
          .where(owned(userId, id))
          .returning();
        return row!;
      });
      return updated && toPublic(updated, await countItems(id));
    },

    async remove(userId: string, id: string) {
      const removed = await db.delete(sources).where(owned(userId, id)).returning({ id: sources.id });
      return removed.length > 0;
    },

    /** Newest first. */
    async listItems(userId: string, { sourceId, page, pageSize }: { sourceId?: string; page: number; pageSize: number }) {
      const rows = await db
        .select(itemColumns)
        .from(items)
        .where(and(eq(items.userId, userId), sourceId ? eq(items.sourceId, sourceId) : undefined))
        .orderBy(sql`${items.publishedAt} desc nulls last`, desc(items.createdAt), asc(items.id))
        .limit(pageSize + 1)
        .offset((page - 1) * pageSize);
      return { items: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
    },

    async setBlocked(userId: string, itemId: string, blocked: boolean) {
      const [row] = await db
        .update(items)
        .set({ blocked })
        .where(and(eq(items.id, itemId), eq(items.userId, userId)))
        .returning(itemColumns);
      return row ?? null;
    },

    /** For the worker only: covers every user. */
    async listDue(max: number, now = new Date()) {
      return db
        .select({ id: sources.id, userId: sources.userId })
        .from(sources)
        .where(and(eq(sources.active, true), lte(sources.nextFetchAt, now)))
        .orderBy(asc(sources.nextFetchAt))
        .limit(max);
    },
  };
}

export type SourceStore = ReturnType<typeof createSourceStore>;
