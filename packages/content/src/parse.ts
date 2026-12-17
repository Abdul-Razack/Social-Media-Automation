import { z } from "zod";

const reply = z.object({
  hooks: z.array(z.string()).min(1),
  body: z.string().min(1),
  hashtags: z.array(z.string()).default([]),
  cardText: z.string().default(""),
});

const plain = (text: string) =>
  text
    .replaceAll("\u0000", "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Models often wrap JSON in other text, so this looks for the object inside. Null if there is none. */
export function parseReply(text: string, limits: { hooks: number; hashtags: number }) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const parsed = reply.safeParse(value);
  if (!parsed.success) return null;

  const hooks = parsed.data.hooks.map((hook) => plain(hook).replace(/\s+/g, " ")).filter(Boolean);
  const body = plain(parsed.data.body);
  if (hooks.length === 0 || !body) return null;
  return {
    hooks: [...new Set(hooks)].slice(0, limits.hooks),
    body,
    hashtags: parsed.data.hashtags
      .map((tag) => tag.replace(/[^\p{L}\p{M}\p{N}_]/gu, ""))
      .filter(Boolean)
      .slice(0, limits.hashtags),
    cardText: plain(parsed.data.cardText).replace(/\s+/g, " ").slice(0, 200) || hooks[0]!.slice(0, 200),
  };
}
