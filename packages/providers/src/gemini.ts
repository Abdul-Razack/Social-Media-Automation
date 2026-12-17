import { AiError } from "./errors.ts";
import { DEFAULT_MAX_OUTPUT_TOKENS, postJson, type Generate } from "./http.ts";

interface GeminiError {
  error?: { status?: string; details?: { reason?: string; violations?: { quotaId?: string }[] }[] };
}

interface GeminiReply {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

export const createGemini =
  (model: string): Generate =>
  async (request) => {
    const reply = (await postJson({
      url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      headers: { "x-goog-api-key": request.apiKey },
      signal: request.signal,
      body: {
        ...(request.system && { systemInstruction: { parts: [{ text: request.system }] } }),
        contents: [{ role: "user", parts: [{ text: request.prompt }] }],
        generationConfig: {
          maxOutputTokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingLevel: "LOW" },
        },
      },
      classify(status, body) {
        const { error } = (body ?? {}) as GeminiError;
        const details = error?.details ?? [];
        // Gemini answers a wrong key with 400, not 401.
        if (details.some((detail) => detail.reason === "API_KEY_INVALID")) return "invalid_key";
        if (status === 400 && error?.status === "FAILED_PRECONDITION") return "no_access";
        const usedUpToday = details.some((detail) =>
          detail.violations?.some((violation) => violation.quotaId?.includes("PerDay")),
        );
        if (status === 429 && usedUpToday) return "quota";
        return undefined;
      },
    })) as GeminiReply | null;

    const candidate = reply?.candidates?.[0];
    if (reply?.promptFeedback?.blockReason) throw new AiError("blocked");
    const text = (candidate?.content?.parts ?? [])
      .filter((part) => !part.thought)
      .map((part) => part.text ?? "")
      .join("")
      .trim();
    const reason = candidate?.finishReason;
    if (reason && reason !== "STOP" && reason !== "MAX_TOKENS") throw new AiError("blocked");
    if (!text || reason === "MAX_TOKENS") throw new AiError("incomplete");

    const usage = reply?.usageMetadata;
    return {
      text,
      inputTokens: usage?.promptTokenCount ?? 0,
      outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
    };
  };
