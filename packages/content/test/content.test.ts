import { describe, expect, it } from "vitest";
import { parseReply } from "../src/parse.ts";
import { buildPrompt } from "../src/prompt.ts";
import {
  checkPost, createDraft, preferencesSchema, UnreadableReplyError,
  type ContentSettings, type DraftRequest, type Material, type Preferences,
} from "../src/index.ts";

const schema = preferencesSchema({ maxLength: { default: 1200, min: 200, max: 2200 } });
const settings: ContentSettings = { hookCount: 3, maxSourceLength: 8000, recentDays: 30, copiedWords: 8 };
const now = new Date("2026-12-17T00:00:00Z");
const material: Material = {
  kind: "article",
  title: "Moving to Azure",
  text: "We moved 12 databases for Contoso in 2,500 hours. The whole team learned that planning the order of the moves matters most.",
  url: "https://blog.test/azure",
  publishedAt: new Date("2026-12-10T00:00:00Z"),
  mine: false,
};
const request = (extra: Partial<DraftRequest> = {}, prefs: Partial<Preferences> = {}): DraftRequest => ({
  material, settings, now, preferences: schema.parse(prefs), ...extra,
});
const check = (body: string, prefs: Partial<Preferences> = {}, extra: Partial<Material> = {}, cardText = "") =>
  checkPost({ hook: "Opening.", body: `${body}\n\nSource: ${material.url}`, cardText }, {
    ...request({}, prefs), material: { ...material, ...extra },
  }).map(({ kind, found }) => (found ? `${kind}: ${found}` : kind));
const reply = (body: string, extra: object = {}) =>
  JSON.stringify({ hooks: ["One.", "Two.", "Three."], body, hashtags: ["Azure", "#Cloud Move"], cardText: "Plan first.", ...extra });

describe("checks", () => {
  it("passes a clean post", () => expect(check("They moved 12 databases in 2500 hours, reported on 10 December 2026.")).toEqual([]));

  it.each<[string, string[], Partial<Preferences>?]>([
    ["It took 40 people.", ["unknown_number: 40"]],
    ["It grew 12.5%.", ["unknown_number: 12.5"]],
    ["1. Plan\n2. Move\n3. Rest", []],
    ["A game-changer for teams.", ["banned_phrase: Game-Changer"], { bannedPhrases: ["Game-Changer"] }],
    ["A great start.", [], { bannedPhrases: ["art"] }],
    ["We helped CONTOSO.", ["client_name: Contoso"], { clientNames: ["Contoso"] }],
    ["எங்கள் நிறுவனம் வளர்ந்தது", ["client_name: நிறுவனம்"], { clientNames: ["நிறுவனம்"] }],
    ["See https://evil.test/x.", ["unknown_link: https://evil.test/x"]],
    ["They say planning the order of the moves matters most of all.", ["copied_text: planning the order of the moves matters most"]],
    ["word ".repeat(300), ["too_long"]],
  ])("%s", (body, expected, prefs) => expect(check(body, prefs)).toEqual(expected));

  it("checks the words on the card too", () => expect(check("Fine.", {}, {}, "Saved 99 hours")).toEqual(["unknown_number: 99"]));
  it("lets people repeat their own words", () =>
    expect(check("Planning the order of the moves matters most.", {}, { mine: true })).toEqual([]));
  it("misses the source link when it's gone", () => {
    const problems = checkPost({ hook: "Hi", body: "No link", cardText: "" }, request());
    expect(problems).toEqual([{ kind: "missing_credit" }]);
  });
  it("wants no link at all for a private repo, not even its own", () => {
    const privateRepo = { ...material, url: "https://github.com/acme/secret", private: true };
    expect(checkPost({ hook: "Hi", body: "No link", cardText: "" }, { ...request(), material: privateRepo })).toEqual([]);
    expect(
      checkPost({ hook: "Hi", body: "See https://github.com/acme/secret", cardText: "" }, { ...request(), material: privateRepo }),
    ).toEqual([{ kind: "unknown_link", found: "https://github.com/acme/secret" }]);
  });
});

describe("prompt", () => {
  it("never sends client names to the AI", () => {
    const { system, prompt } = buildPrompt(
      request({ note: "Mention contoso" }, { clientNames: ["Contoso"], about: "I work with Contoso", examples: ["Contoso rocks"] }));
    expect(`${system}${prompt}`).not.toMatch(/contoso/i);
    expect(prompt).toContain("12 databases for a client");
  });

  it("marks the source with a name it can't guess", () => {
    const [a, b] = [buildPrompt(request()).prompt, buildPrompt(request()).prompt];
    expect(/<(source-\w+)>/.exec(a)![1]).not.toBe(/<(source-\w+)>/.exec(b)![1]);
  });

  it("treats old and other people's work as what they are", () => {
    expect(buildPrompt(request()).system).toMatch(/someone else's work/);
    expect(buildPrompt(request()).system).not.toMatch(/from the past/);
    const old = { ...material, mine: true, publishedAt: new Date("2025-01-01T00:00:00Z") };
    expect(buildPrompt(request({ material: old })).system).toMatch(/Write as "I"[\s\S]*from the past/);
  });
});

describe("reading the reply", () => {
  const limits = { hooks: 3, hashtags: 2 };
  it("finds JSON inside other text, and cleans it", () => {
    const text = "Here you go:\n```json\n" + reply("**Bold** move", { hashtags: ["#A b", "", "c", "d"] }) + "\n```";
    expect(parseReply(text, limits)).toMatchObject({ body: "Bold move", hashtags: ["Ab", "c"] });
  });
  it.each(["", "Sorry, no.", "{", '{"hooks":[],"body":"x"}', '{"hooks":["a"]}', '{"hooks":[" "],"body":"x"}'])(
    "gives nothing for %s", (text) => expect(parseReply(text, limits)).toBeNull());
});

describe("writing", () => {
  const writer = (...answers: (string | Error)[]) => {
    const prompts: string[] = [];
    return {
      prompts,
      write: async ({ prompt }: { prompt: string }) => {
        prompts.push(prompt);
        const answer = answers[prompts.length - 1]!;
        if (answer instanceof Error) throw answer;
        return answer;
      },
    };
  };

  it("adds hashtags and the source link itself", async () => {
    const ai = writer(reply("They planned first."));
    const draft = await createDraft(ai.write, request());
    expect(draft).toMatchObject({ hook: "One.", hooks: ["One.", "Two.", "Three."], problems: [] });
    expect(draft.body).toBe("They planned first.\n\n#Azure #CloudMove\n\nSource: https://blog.test/azure");
    expect(ai.prompts).toHaveLength(1);
  });

  it("leaves the link out for a private repo, and asks the AI not to name it", async () => {
    const ai = writer(reply("They planned first."));
    const privateRepo = { ...material, url: "https://github.com/acme/secret", private: true };
    const draft = await createDraft(ai.write, request({ material: privateRepo }));
    expect(draft.body).toBe("They planned first.\n\n#Azure #CloudMove");
    expect(draft.problems).toEqual([]);
    expect(buildPrompt(request({ material: privateRepo })).system).toContain("never name the repository");
  });

  it("tries once more with the problems explained, without naming a client", async () => {
    const ai = writer(reply("Contoso saved 99 hours."), reply("They planned first."));
    const draft = await createDraft(ai.write, request({}, { clientNames: ["Contoso"] }));
    expect(draft.problems).toEqual([]);
    expect(ai.prompts[1]).toMatch(/99/);
    expect(ai.prompts[1]).not.toMatch(/contoso/i);
  });

  it("keeps the better try, with its problems marked", async () => {
    const ai = writer(reply("It took 40 days."), reply("It took 41 days and 42 nights."));
    expect((await createDraft(ai.write, request())).problems).toEqual([{ kind: "unknown_number", found: "40" }]);
    const failing = writer(reply("It took 40 days."), new Error("down"));
    expect((await createDraft(failing.write, request())).body).toContain("40 days");
  });

  it("gives up after two replies that aren't posts", async () => {
    await expect(createDraft(writer("no", "still no").write, request())).rejects.toThrow(UnreadableReplyError);
    expect((await createDraft(writer("no", reply("They planned.")).write, request())).hook).toBe("One.");
  });
});

it("fills in preferences nobody has set, and refuses bad ones", () => {
  expect(schema.parse({})).toMatchObject({ maxLength: 1200, language: "English", card: { size: "square" } });
  expect(schema.safeParse({ maxLength: 5000 }).success).toBe(false);
  expect(schema.safeParse({ card: { ink: "red;}" } }).success).toBe(false);
});
