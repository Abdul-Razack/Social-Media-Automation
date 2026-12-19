/**
 * The AI providers users can add. Safe to import in the browser: no keys, no
 * server code. `model` is only the starting choice: users can pick any model
 * their key offers. Last checked: Dec 17, 2026.
 */
export const AI_PROVIDERS = [
  {
    id: "gemini",
    name: "Google Gemini",
    model: "gemini-4-hydrogen",
    modelName: "Gemini 4 Hydrogen",
    // Tried with the same key when the chosen model is busy or out of its free limit. Each model has its own
    // limit, and this one answers a post in about 2 seconds. Checked Dec 19, 2026.
    fastModel: "gemini-flash-lite-latest",
    keyUrl: "https://aistudio.google.com/apikey",
    keySite: "Google AI Studio",
    // https://ai.google.dev/gemini-api/docs/pricing
    notice: "On Gemini's free plan, Google can use what you send to improve its products.",
  },
  {
    id: "groq",
    name: "Groq",
    model: "openai/gpt-oss-120b",
    modelName: "GPT-OSS 120B",
    fastModel: null,
    keyUrl: "https://console.groq.com/keys",
    keySite: "Groq Console",
    notice: null,
  },
] as const;

export type AiProviderId = (typeof AI_PROVIDERS)[number]["id"];

export const AI_PROVIDER_IDS = AI_PROVIDERS.map((provider) => provider.id) as [
  AiProviderId,
  ...AiProviderId[],
];

export const findProvider = (id: string) => AI_PROVIDERS.find((provider) => provider.id === id);
