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
  uniqueIndex,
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
    /** Who this is on the other side, so connecting again updates it. Empty for AI keys. */
    externalId: text("external_id"),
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
    // Empty values never clash, so a user can still have several AI keys.
    unique("connections_user_id_provider_external_id_key").on(t.userId, t.provider, t.externalId),
  ],
);

export interface AccountOptions {
  format: "image" | "video";
  /** YouTube only. */
  privacy: "public" | "unlisted" | "private";
}

/** A place posts can go to, such as one Facebook Page. The platform is text, so a new one needs no migration. */
export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey(),
    userId: ownerId(),
    connectionId: uuid("connection_id").notNull(),
    platform: text("platform").notNull(),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    /** Only for platforms that give each account its own key. */
    encryptedToken: text("encrypted_token"),
    details: jsonb("details").$type<Record<string, string>>().notNull().default({}),
    options: jsonb("options").$type<AccountOptions>().notNull(),
    /** Approved posts go to every account that's switched on. */
    active: boolean("active").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("accounts_user_id_platform_external_id_key").on(t.userId, t.platform, t.externalId),
    index("accounts_connection_id_idx").on(t.connectionId),
    // Covers both columns, so an account can never use another user's connection.
    foreignKey({
      columns: [t.connectionId, t.userId],
      foreignColumns: [connections.id, connections.userId],
    }).onDelete("cascade"),
  ],
);

/** A sign-in that was started but not finished. Single use. Only a hash of its code is kept. */
export const signIns = pgTable("sign_ins", {
  stateHash: text("state_hash").primaryKey(),
  userId: ownerId(),
  gateway: text("gateway").notNull(),
  encryptedVerifier: text("encrypted_verifier").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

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
  /** A private GitHub repo, read with the user's own token. Set from each read. */
  private?: boolean;
  /** GitHub only, set from each read: where the project runs, and the README's pictures. For post pictures. */
  website?: string;
  images?: string[];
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
/** Same shape as MediaLink in @social/sources, which this package doesn't depend on. */
export interface ItemMedia {
  url: string;
  kind: "image" | "video";
  alt?: string;
}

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
    /** Pictures and videos it shows, as links only: nothing is downloaded to keep. */
    media: jsonb("media").$type<ItemMedia[]>().notNull().default([]),
    /** A short version for the AI, when the text is long. */
    brief: text("brief"),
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

/** When a user wants their posts for the week prepared. */
export const reviewSettings = pgTable(
  "review_settings",
  {
    userId: ownerId().primaryKey(),
    enabled: boolean("enabled").notNull(),
    /** 0 is Sunday. */
    weekday: integer("weekday").notNull(),
    /** Local time, such as 18:00, in the user's time zone. */
    time: text("time").notNull(),
    posts: integer("posts").notNull(),
    email: boolean("email").notNull(),
    nextAt: timestamp("next_at", { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [index("review_settings_next_at_idx").on(t.nextAt).where(sql`${t.enabled}`)],
);

export const reviewStatus = pgEnum("review_status", ["preparing", "ready"]);

/** One batch of posts to approve together. */
export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    status: reviewStatus("status").notNull().default("preparing"),
    /** Why there are fewer posts than asked for, in our own words. */
    problem: text("problem"),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("reviews_user_id_created_at_idx").on(t.userId, t.createdAt),
    uniqueIndex("reviews_one_preparing_idx").on(t.userId).where(sql`${t.status} = 'preparing'`),
  ],
);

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
  /** From a private repo: the post gets no link. */
  private?: boolean;
  /** A short version for the AI, kept so a rewrite reads the same. */
  brief?: string;
}

export interface PostCard {
  text: string;
  name: string;
  size: string;
  background: string;
  ink: string;
  accent: string;
  /**
   * A picture of the project: a link, or a screenshot or upload kept in the media folder
   * until the post is published. Shown instead of the quote.
   */
  picture?: string;
  /** Written in the frame's address bar. */
  pictureLabel?: string;
  /** The user chose the quote card for this post, though there's a picture. */
  pictureOff?: boolean;
  /** In a browser window under the words, or filling the card. */
  pictureStyle?: "window" | "full";
  /** Which part of the picture shows when it's cut to fit. */
  pictureFocus?: "top" | "center" | "bottom";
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
    /** Goes up each time the text or card changes, so nobody approves a version they haven't seen. */
    version: integer("version").notNull().default(1),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    /** When an approved post goes out. Empty until there's an account to post to. */
    publishAt: timestamp("publish_at", { withTimezone: true }),
    /** The user picked this time, so a change to the usual times leaves it alone. */
    timeChosen: boolean("time_chosen").notNull().default(false),
    reviewId: uuid("review_id").references(() => reviews.id, { onDelete: "set null" }),
    /** A rewrite was asked for in Telegram, so the new version goes there. */
    tellTelegram: boolean("tell_telegram").notNull().default(false),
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
    index("posts_review_id_idx").on(t.reviewId),
    index("posts_writing_idx").on(t.createdAt).where(sql`${t.writing} = 'writing'`),
    index("posts_publish_at_idx").on(t.publishAt).where(sql`${t.status} = 'approved'`),
  ],
);

/** The days and times a user wants posts to go out. */
export const postingSettings = pgTable("posting_settings", {
  userId: ownerId().primaryKey(),
  /** 0 is Sunday. */
  weekdays: jsonb("weekdays").$type<number[]>().notNull(),
  /** Local times, such as 09:00, in the user's time zone. */
  times: jsonb("times").$type<string[]>().notNull(),
  paused: boolean("paused").notNull(),
  updatedAt: updatedAt(),
});

/** How many posts of each kind, compared with the other. 0 leaves a kind out. */
export interface SourceMix {
  github: number;
  internet: number;
}

/** A user's running plan. The days and times are in posting_settings. Removed when it ends. */
export const plans = pgTable(
  "plans",
  {
    userId: ownerId().primaryKey(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    /** Empty means it keeps going until the user stops it. */
    endsAt: timestamp("ends_at", { withTimezone: true }),
    mix: jsonb("mix").$type<SourceMix>().notNull(),
    remind: boolean("remind").notNull(),
    /** The weekly review was off before, so it goes off again with the plan. */
    startedReviews: boolean("started_reviews").notNull(),
    /** When to write more drafts next. */
    nextFillAt: timestamp("next_fill_at", { withTimezone: true }).notNull(),
    /** Why it can't write enough drafts, in our own words. */
    problem: text("problem"),
    updatedAt: updatedAt(),
  },
  (t) => [index("plans_next_fill_at_idx").on(t.nextFillAt), index("plans_ends_at_idx").on(t.endsAt)],
);

/** A reminder or alert. Kept after sending, so the same one is never sent twice. */
export const notices = pgTable(
  "notices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    /** What it's about, such as one empty time in a plan. */
    key: text("key").notNull(),
    title: text("title").notNull(),
    text: text("text").notNull(),
    /** The dashboard page that helps. */
    path: text("path").notNull(),
    /** The ways it still has to be sent. Empty when it's done. */
    waiting: jsonb("waiting").$type<("email" | "telegram")[]>().notNull().default(["email", "telegram"]),
    failures: integer("failures").notNull().default(0),
    nextTryAt: timestamp("next_try_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("notices_user_id_key_key").on(t.userId, t.key),
    index("notices_next_try_at_idx").on(t.nextTryAt).where(sql`${t.waiting} <> '[]'::jsonb`),
  ],
);

export const targetStatus = pgEnum("target_status", ["scheduled", "publishing", "published", "failed"]);

/** One post going to one account. Created when its time comes, so one can fail while another works. */
export const postTargets = pgTable(
  "post_targets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: ownerId(),
    postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
    /** Empty once the account is disconnected. The history stays. */
    accountId: uuid("account_id").references(() => accounts.id, { onDelete: "set null" }),
    platform: text("platform").notNull(),
    accountExternalId: text("account_external_id").notNull(),
    accountName: text("account_name").notNull(),
    status: targetStatus("status").notNull().default("scheduled"),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    /** When to work on it next. Also keeps two workers from taking the same one. */
    nextTryAt: timestamp("next_try_at", { withTimezone: true }).notNull(),
    failures: integer("failures").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }),
    /** Since when the platform has been working on it. */
    waitingSince: timestamp("waiting_since", { withTimezone: true }),
    /** How far it has come. Encrypted, because an upload address works like a key. */
    encryptedProgress: text("encrypted_progress"),
    externalId: text("external_id"),
    url: text("url"),
    error: text("error"),
    /** When the user was told that it failed. */
    alertedAt: timestamp("alerted_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("post_targets_to_alert_idx").on(t.userId).where(sql`${t.status} = 'failed' and ${t.alertedAt} is null`),
    unique("post_targets_post_id_platform_account_key").on(t.postId, t.platform, t.accountExternalId),
    index("post_targets_user_id_due_at_idx").on(t.userId, t.dueAt),
    index("post_targets_next_try_at_idx").on(t.nextTryAt).where(sql`${t.status} in ('scheduled', 'publishing')`),
  ],
);

/** The private Telegram chat a user linked. One chat belongs to one user. */
export const telegramChats = pgTable("telegram_chats", {
  userId: ownerId().primaryKey(),
  chatId: text("chat_id").notNull().unique(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

/** Single-use codes for linking a chat. Only a hash is kept. */
export const telegramCodes = pgTable("telegram_codes", {
  codeHash: text("code_hash").primaryKey(),
  userId: ownerId(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/** Which post a Telegram message is about, so a button or a reply can be matched to it. */
export const telegramMessages = pgTable(
  "telegram_messages",
  {
    chatId: text("chat_id").notNull(),
    messageId: integer("message_id").notNull(),
    userId: ownerId(),
    postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
    /** "post" shows a post, "edit" asks for new text, "note" asks what to change. */
    kind: text("kind").notNull(),
    version: integer("version").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.chatId, t.messageId] }),
    index("telegram_messages_post_id_idx").on(t.postId),
  ],
);
