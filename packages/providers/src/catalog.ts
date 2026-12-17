/**
 * The AI providers users can add. Safe to import in the browser: no keys, no
 * server code. Providers retire models often, so check these when one fails
 * with "model_unavailable". Last checked: Dec 17, 2026.
 */
export const AI_PROVIDERS = [
  {
    id: "gemini",
    name: "Google Gemini",
    model: "gemini-4-hydrogen",
    modelName: "Gemini 4 Hydrogen",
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
