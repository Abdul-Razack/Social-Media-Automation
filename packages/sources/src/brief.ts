import type { MediaLink } from "./media.ts";

/** About a minute's reading: enough for one post, and much less for the AI to read. */
export const BRIEF_LENGTH = 1800;

/** Install steps, code, tables and bare links tell the AI nothing worth posting. */
const NOISE = [
  /^\s*(\$|>|#!|npm |pnpm |yarn |npx |git |docker |cd |pip |brew |curl |wget |make |go |cargo |sudo )/i,
  /^\s*\|.*\|\s*$/,
  /^\s*(https?:\/\/\S+|www\.\S+)\s*$/i,
  /^[\s\-=_*#~`|]+$/,
  /^\s*(import|export|const|let|var|function|class|def|return|from|public|private)\b.*[;{}()=]/,
];
const looksLikeCode = (line: string) =>
  NOISE.some((pattern) => pattern.test(line)) || (line.match(/[{}();=<>]/g)?.length ?? 0) > line.length / 12;

const hasNumber = (line: string) => /\d/.test(line);
const isPoint = (line: string) => /^\s*([-*•]|\d+[.)])\s+/.test(line);

/**
 * A short version of a source for the AI to write from, made without AI: the opening,
 * then lines with numbers, then short points, in their original order. Its words are all
 * the source's own, so the checks against the full text still work.
 * Undefined when the text is short enough to send whole and there are no pictures to describe.
 */
export function makeBrief(text: string, media: MediaLink[] = []): string | undefined {
  const captions = [...new Set(media.filter((link) => link.kind === "image" && link.alt && link.alt !== "Main picture").map((link) => link.alt!))].slice(0, 4);
  const pictures = captions.length > 0 ? `\n\nPictures in the source: ${captions.join("; ")}.` : "";
  if (text.length <= BRIEF_LENGTH) return pictures ? `${text}${pictures}` : undefined;

  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 2 && !looksLikeCode(line));
  // Lower ranks are kept first.
  const rank = (line: string, index: number) => (index < 4 ? 0 : hasNumber(line) ? 1 : isPoint(line) && line.length < 200 ? 2 : 3);
  const order = lines.map((line, index) => ({ line, index, rank: rank(line, index) })).sort((a, b) => a.rank - b.rank || a.index - b.index);

  const kept = new Set<number>();
  let used = 0;
  for (const { line, index } of order) {
    if (used + line.length + 1 > BRIEF_LENGTH) continue;
    kept.add(index);
    used += line.length + 1;
  }
  const brief = lines.filter((_, index) => kept.has(index)).join("\n");
  return brief ? `${brief}${pictures}` : undefined;
}
