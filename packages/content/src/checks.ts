import type { Preferences } from "./preferences.ts";
import type { ContentSettings, Material, PostText, Problem } from "./types.ts";

const LINK = /\bhttps?:\/\/[^\s<>"]+|\bwww\.[^\s<>"]+/gi;
const withoutLinks = (text: string) => text.replace(LINK, " ");
const trimLink = (link: string) => link.replace(/[.,;:!?)\]}'"]+$/, "");

/** Matches whole words only, in any language, so "art" isn't found inside "start". */
export function phrasePattern(phrase: string) {
  const escaped = phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
}

function numbersIn(text: string) {
  return (
    withoutLinks(text)
      // The 1. 2. 3. of a list isn't a fact.
      .replace(/^\s*\d{1,2}[.)]\s/gm, " ")
      .match(/\d+(?:[.,]\d+)*/g) ?? []
  ).map((number) => ({ number, value: number.replaceAll(",", "") }));
}

const wordsIn = (text: string) => withoutLinks(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function* runsOf(words: string[], length: number) {
  for (let start = 0; start + length <= words.length; start++) {
    yield words.slice(start, start + length).join(" ");
  }
}

export const composePost = ({ hook, body }: Pick<PostText, "hook" | "body">) =>
  [hook.trim(), body.trim()].filter(Boolean).join("\n\n");

/** Everything here is checked by plain code. The AI is never asked to judge its own work. */
export function checkPost(
  post: PostText,
  {
    material,
    preferences,
    settings,
    now,
  }: { material: Material; preferences: Preferences; settings: ContentSettings; now: Date },
): Problem[] {
  const problems: Problem[] = [];
  const text = composePost(post);
  const everything = `${text}\n${post.cardText}`;

  if (text.length > preferences.maxLength) problems.push({ kind: "too_long" });

  for (const [kind, phrases] of [
    ["banned_phrase", preferences.bannedPhrases],
    ["client_name", preferences.clientNames],
  ] as const) {
    for (const phrase of phrases) {
      if (phrasePattern(phrase).test(everything)) problems.push({ kind, found: phrase });
    }
  }

  const dates = [now, material.publishedAt].flatMap((date) =>
    date ? [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()] : [],
  );
  const known = new Set([
    ...numbersIn(`${material.title}\n${material.text}`).map(({ value }) => value),
    ...dates.map(String),
  ]);
  const unknown = numbersIn(everything).filter(({ value }) => !known.has(value));
  for (const number of new Set(unknown.map((item) => item.number))) {
    problems.push({ kind: "unknown_number", found: number });
  }

  const links = (everything.match(LINK) ?? []).map(trimLink);
  for (const link of new Set(links)) {
    // A private repo's link is no use to readers, so no link at all is expected.
    if (material.private || link !== trimLink(material.url)) problems.push({ kind: "unknown_link", found: link });
  }
  if (!material.private && !text.includes(material.url)) problems.push({ kind: "missing_credit" });

  // Repeating your own words is fine.
  if (!material.mine) {
    const source = new Set(runsOf(wordsIn(material.text), settings.copiedWords));
    const title = wordsIn(material.title).join(" ");
    for (const run of runsOf(wordsIn(everything), settings.copiedWords)) {
      if (source.has(run) && !title.includes(run)) {
        problems.push({ kind: "copied_text", found: run });
        break;
      }
    }
  }
  return problems;
}
