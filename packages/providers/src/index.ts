import { AI_PROVIDERS, type AiProviderId } from "./catalog.ts";
import { createGemini } from "./gemini.ts";
import { createGroq } from "./groq.ts";
import type { Generate } from "./http.ts";

export * from "./catalog.ts";
export * from "./errors.ts";
export type { Generate, GenerateRequest, GenerateResult } from "./http.ts";

/** To add a provider: one file like groq.ts, one entry in catalog.ts, one line here. */
const factories: Record<AiProviderId, (model: string) => Generate> = {
  gemini: createGemini,
  groq: createGroq,
};

export type AiClients = Record<string, Generate | undefined>;

export function createAiClients(): AiClients {
  return Object.fromEntries(AI_PROVIDERS.map(({ id, model }) => [id, factories[id](model)]));
}
