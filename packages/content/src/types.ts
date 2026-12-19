import type { Preferences } from "./preferences.ts";

/** What a post is about. The text comes from outside and is never trusted. */
export interface Material {
  kind: string;
  title: string;
  text: string;
  url: string;
  publishedAt: Date | null;
  /** The user's own work, so the post may say "I". */
  mine: boolean;
  /** From a private repo. Readers couldn't open its link, so the post has none. */
  private?: boolean;
  /** A short version of the text. The AI reads this instead; the checks still use the full text. */
  brief?: string;
}

export interface ContentSettings {
  hookCount: number;
  /** Most characters of the source sent to the AI. */
  maxSourceLength: number;
  /** Anything older is written about as past work. */
  recentDays: number;
  /** This many words in a row from the source counts as copying. */
  copiedWords: number;
}

export const PROBLEM_MESSAGES = {
  too_long: "The post is longer than your limit.",
  banned_phrase: "It uses a phrase you asked to avoid:",
  client_name: "It names one of your clients:",
  unknown_number: "This number isn't in the source:",
  unknown_link: "This link isn't the source:",
  missing_credit: "The link to the source is missing.",
  copied_text: "This is copied from the source:",
} as const;

export interface Problem {
  kind: keyof typeof PROBLEM_MESSAGES;
  /** The words that caused it. */
  found?: string;
}

export interface PostText {
  hook: string;
  body: string;
  cardText: string;
}

export interface Draft extends PostText {
  hooks: string[];
  problems: Problem[];
}

export interface DraftRequest {
  material: Material;
  preferences: Preferences;
  settings: ContentSettings;
  /** What the user wants changed in a rewrite. */
  note?: string;
  now: Date;
}
