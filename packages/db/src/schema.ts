import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// --- Accounts. The shape of these tables is set by Better Auth. ---

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  timeZone: text("time_zone").notNull().default("UTC"),
  plan: text("plan").notNull().default("free"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

const ownerId = () =>
  text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: ownerId(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

/** How a user logs in: a password now, Google login later. Not social posting accounts. */
export const loginAccounts = pgTable(
  "login_accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: ownerId(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("login_accounts_user_id_idx").on(t.userId)],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

export const rateLimits = pgTable("rate_limits", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// --- Product tables. Every one carries a user_id. ---

export const connectionType = pgEnum("connection_type", [
  "ai",
  "search",
  "source",
  "platform",
  "messaging",
]);

export const connectionStatus = pgEnum("connection_status", ["untested", "working", "failed"]);

export const connections = pgTable(
  "connections",
  {
    id: uuid("id").primaryKey(),
    userId: ownerId(),
    type: connectionType("type").notNull(),
    provider: text("provider").notNull(),
    label: text("label").notNull(),
    /** The AI model the user chose. Empty means the provider's starting model. */
    model: text("model"),
    encryptedSecret: text("encrypted_secret").notNull(),
    /** Last 4 characters, the only part ever shown again. */
    secretHint: text("secret_hint").notNull(),
    status: connectionStatus("status").notNull().default("untested"),
    /** Why the last call failed, as a short code. Never the provider's own text. */
    lastError: text("last_error"),
    lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("connections_user_id_idx").on(t.userId),
    unique("connections_id_user_id_key").on(t.id, t.userId),
  ],
);

export const aiTask = pgEnum("ai_task", ["write"]);

/** The order a user's AI connections are tried for each task. Position 0 goes first. */
export const aiRoutes = pgTable(
  "ai_routes",
  {
    userId: ownerId(),
    task: aiTask("task").notNull(),
    connectionId: uuid("connection_id").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.task, t.connectionId] }),
    // Covers both columns, so a route can never point at another user's connection.
    foreignKey({
      columns: [t.connectionId, t.userId],
      foreignColumns: [connections.id, connections.userId],
    }).onDelete("cascade"),
  ],
);

export interface SourceOptions {
  /** GitHub only: keep just this person's work. */
  author?: string;
  maxAgeDays: number;
  refreshHours: number;
  /** This is the user's own work, so posts may say "I". */
  mine?: boolean;
}

/** Where post ideas come from. The type is text, so a new kind of source needs no migration. */
export const sources = pgTable(
  "sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    type: text("type").notNull(),
    address: text("address").notNull(),
    name: text("name").notNull(),
    options: jsonb("options").$type<SourceOptions>().notNull(),
    active: boolean("active").notNull().default(true),
    /** Why the last read failed, as a short code. */
    lastError: text("last_error"),
    /** The last time it was read successfully. */
    lastFetchedAt: timestamp("last_fetched_at", { withTimezone: true }),
    nextFetchAt: timestamp("next_fetch_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("sources_user_id_type_address_key").on(t.userId, t.type, t.address),
    unique("sources_id_user_id_key").on(t.id, t.userId),
    index("sources_next_fetch_at_idx").on(t.nextFetchAt).where(sql`${t.active}`),
  ],
);

export const itemPrivacy = pgEnum("item_privacy", ["public", "private"]);

/** One thing a post can be about. The text comes from outside, so never trust it as instructions. */
export const items = pgTable(
  "items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    sourceId: uuid("source_id").notNull(),
    externalId: text("external_id").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    text: text("text").notNull(),
    url: text("url").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    privacy: itemPrivacy("privacy").notNull().default("public"),
    /** Too little text to write from, even after opening its link. */
    thin: boolean("thin").notNull().default(false),
    /** The user asked never to post about this. */
    blocked: boolean("blocked").notNull().default(false),
    /** Set once a draft uses it. From then on its text no longer changes. */
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("items_source_id_external_id_key").on(t.sourceId, t.externalId),
    index("items_user_id_published_at_idx").on(t.userId, t.publishedAt),
    // Covers both columns, so an item can never belong to another user's source.
    foreignKey({
      columns: [t.sourceId, t.userId],
      foreignColumns: [sources.id, sources.userId],
    }).onDelete("cascade"),
  ],
);

/** How a user wants their posts written. The shape is checked by @social/content. */
export const preferences = pgTable("preferences", {
  userId: ownerId().primaryKey(),
  values: jsonb("values").$type<Record<string, unknown>>().notNull(),
  updatedAt: updatedAt(),
});

export const postStatus = pgEnum("post_status", ["draft", "awaiting_approval", "approved", "skipped"]);
export const writingState = pgEnum("writing_state", ["writing", "ready", "failed"]);

/** What a post was written from. A copy, so a post can be checked after its source is gone. */
export interface PostSource {
  kind: string;
  title: string;
  text: string;
  url: string;
  publishedAt: string | null;
  mine: boolean;
}

export interface PostCard {
  text: string;
  name: string;
  size: string;
  background: string;
  ink: string;
  accent: string;
}

export const posts = pgTable(
  "posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    /** Empty once its source is deleted. The post stays. */
    itemId: uuid("item_id").references(() => items.id, { onDelete: "set null" }),
    /** We picked the item, so we may swap it for another one if it can't be used. */
    autoPicked: boolean("auto_picked").notNull(),
    status: postStatus("status").notNull().default("draft"),
    writing: writingState("writing").notNull().default("writing"),
    /** Why it couldn't be written, in our own words. */
    error: text("error"),
    /** What the user asked to change in a rewrite. */
    note: text("note"),
    source: jsonb("source").$type<PostSource>(),
    hooks: jsonb("hooks").$type<string[]>().notNull().default([]),
    hook: text("hook").notNull().default(""),
    body: text("body").notNull().default(""),
    card: jsonb("card").$type<PostCard>(),
    problems: jsonb("problems").$type<{ kind: string; found?: string }[]>().notNull().default([]),
    /** The connection and model that wrote it. */
    writtenBy: text("written_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("posts_user_id_created_at_idx").on(t.userId, t.createdAt),
    index("posts_writing_idx").on(t.createdAt).where(sql`${t.writing} = 'writing'`),
  ],
);
