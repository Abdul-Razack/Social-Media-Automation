import { z } from "zod";

/** The shapes a quote card can have, in pixels. */
export const CARD_SIZES = [
  { id: "square", name: "Square", width: 1080, height: 1080 },
  { id: "portrait", name: "Portrait", width: 1080, height: 1350 },
] as const;

const line = (max: number) => z.string().trim().max(max, `Use ${max} characters or fewer.`);
const list = (max: number, length: number) =>
  z
    .array(z.string().trim().min(1).max(length, `Keep each one under ${length} characters.`))
    .max(max, `Add ${max} at most.`);
const colour = z.string().regex(/^#[\da-f]{6}$/i, "Choose a colour.");

export interface PreferenceLimits {
  /** Longest post a user can ask for, and where the setting starts. */
  maxLength: { default: number; min: number; max: number };
}

/**
 * What a user tells us about their writing. The defaults are only a starting
 * point. Saved as one JSON value, so a new preference needs no migration.
 */
export function preferencesSchema({ maxLength }: PreferenceLimits) {
  const lengthMessage = `Length must be between ${maxLength.min} and ${maxLength.max} characters.`;
  return z.object({
    about: line(1000).default(""),
    audience: line(500).default(""),
    tone: line(500).default("Friendly, plain and direct."),
    language: line(60).min(1, "Type a language.").default("English"),
    maxLength: z
      .number(lengthMessage)
      .int(lengthMessage)
      .min(maxLength.min, lengthMessage)
      .max(maxLength.max, lengthMessage)
      .default(maxLength.default),
    hashtags: z.number().int().min(0).max(10, "Use 10 hashtags at most.").default(3),
    emoji: z.boolean().default(false),
    bannedPhrases: list(100, 100).default([]),
    clientNames: list(200, 100).default([]),
    examples: list(5, 3000).default([]),
    creditText: line(40).min(1, "Type the words before a source link.").default("Source:"),
    card: z
      .object({
        name: line(60).default(""),
        size: z.enum(CARD_SIZES.map((size) => size.id)).default("square"),
        background: colour.default("#14261c"),
        ink: colour.default("#ffffff"),
        accent: colour.default("#6fcf9a"),
      })
      .prefault({}),
  });
}

export type Preferences = z.infer<ReturnType<typeof preferencesSchema>>;
export type CardStyle = Preferences["card"];
