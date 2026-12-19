import { checkPost } from "./checks.ts";
import { parseReply } from "./parse.ts";
import { buildPrompt, describeProblems } from "./prompt.ts";
import type { Draft, DraftRequest, Problem } from "./types.ts";

export { checkPost, composePost } from "./checks.ts";
export { hideNames } from "./prompt.ts";
export * from "./preferences.ts";
export * from "./types.ts";

/** The AI answered, but not with a post. */
export class UnreadableReplyError extends Error {
  override name = "UnreadableReplyError";
  constructor() {
    super("The AI didn't return a usable post. Try again, or choose another model.");
  }
}

export type Write = (request: { system: string; prompt: string }) => Promise<string>;

/** Writes a post and checks it. If a check fails it tries once more, and keeps the better result. */
export async function createDraft(write: Write, request: DraftRequest): Promise<Draft> {
  const { material, preferences, settings } = request;
  const { system, prompt } = buildPrompt(request);

  async function attempt(feedback?: string): Promise<Draft | null> {
    const text = await write({ system, prompt: feedback ? `${prompt}\n\n${feedback}` : prompt });
    const reply = parseReply(text, { hooks: settings.hookCount, hashtags: preferences.hashtags });
    if (!reply) return null;
    const body = [
      reply.body,
      reply.hashtags.map((tag) => `#${tag}`).join(" "),
      !material.private && `${preferences.creditText} ${material.url}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    // Every opening line is checked, so a problem can't hide in one that isn't chosen yet.
    const clean = (hook: string) => checkPost({ hook, body, cardText: reply.cardText }, request);
    const checked = reply.hooks.map((hook) => ({ hook, problems: clean(hook) }));
    const best = checked.reduce((a, b) => (b.problems.length < a.problems.length ? b : a));
    return { hook: best.hook, hooks: reply.hooks, body, cardText: reply.cardText, problems: best.problems };
  }

  const first = await attempt();
  if (first && first.problems.length === 0) return first;
  let second: Draft | null = null;
  try {
    second = await attempt(
      first ? describeProblems(first.problems as Problem[]) : "Your last reply wasn't valid JSON. Reply with the JSON object only.",
    );
  } catch (error) {
    // The first try has problems, but it's better than nothing.
    if (!first) throw error;
  }
  if (first && second) return second.problems.length <= first.problems.length ? second : first;
  const result = second ?? first;
  if (!result) throw new UnreadableReplyError();
  return result;
}
