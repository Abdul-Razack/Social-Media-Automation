import type { AiProviderId } from "./catalog.ts";
import { gemini } from "./gemini.ts";
import { groq } from "./groq.ts";
import type { AiClient } from "./http.ts";

export * from "./catalog.ts";
export * from "./errors.ts";
export type { AiClient, AiModel, Generate, GenerateRequest, GenerateResult } from "./http.ts";

/** To add a provider: one file like groq.ts, one entry in catalog.ts, one line here. */
const clients: Record<AiProviderId, AiClient> = { gemini, groq };

export type AiClients = Record<string, AiClient | undefined>;

export const createAiClients = (): AiClients => clients;
