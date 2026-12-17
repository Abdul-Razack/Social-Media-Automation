export const AI_PROVIDERS = [
  { id: "gemini", name: "Google Gemini" },
  { id: "claude", name: "Anthropic Claude" },
  { id: "openai", name: "OpenAI" },
  { id: "groq", name: "Groq" },
] as const;

export const providerName = (id: string) =>
  AI_PROVIDERS.find((provider) => provider.id === id)?.name ?? id;
