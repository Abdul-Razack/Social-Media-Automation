import { AiError } from "./errors.ts";
import { DEFAULT_MAX_OUTPUT_TOKENS, postJson, type Generate } from "./http.ts";

interface GroqReply {
  choices?: { message?: { content?: string | null }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export const createGroq =
  (model: string): Generate =>
  async (request) => {
    const reply = (await postJson({
      url: "https://api.groq.com/openai/v1/chat/completions",
      headers: { authorization: `Bearer ${request.apiKey}` },
      signal: request.signal,
      body: {
        model,
        messages: [
          ...(request.system ? [{ role: "system", content: request.system }] : []),
          { role: "user", content: request.prompt },
        ],
        max_completion_tokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        reasoning_effort: "low",
        include_reasoning: false,
      },
      classify(status, body) {
        const code = (body as { error?: { code?: string } } | null)?.error?.code;
        if (code === "model_decommissioned" || code === "model_not_found") return "model_unavailable";
        if (status === 498) return "rate_limited";
        return undefined;
      },
    })) as GroqReply | null;

    const choice = reply?.choices?.[0];
    const text = choice?.message?.content?.trim();
    if (choice?.finish_reason === "content_filter") throw new AiError("blocked");
    if (!text || choice?.finish_reason === "length") throw new AiError("incomplete");
    return {
      text,
      inputTokens: reply?.usage?.prompt_tokens ?? 0,
      outputTokens: reply?.usage?.completion_tokens ?? 0,
    };
  };
