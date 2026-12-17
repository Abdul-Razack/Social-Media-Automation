import { AiError } from "./errors.ts";
import { callJson, DEFAULT_MAX_OUTPUT_TOKENS, withOptionalSettings, type AiClient } from "./http.ts";

interface GroqReply {
  choices?: { message?: { content?: string | null }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

interface GroqModels {
  data?: { id: string; active?: boolean }[];
}

const API = "https://api.groq.com/openai/v1";

function classify(status: number, body: unknown) {
  const code = (body as { error?: { code?: string } } | null)?.error?.code;
  if (code === "model_decommissioned" || code === "model_not_found") return "model_unavailable";
  if (status === 498) return "rate_limited";
  return undefined;
}

export const groq: AiClient = {
  async listModels({ apiKey, signal }) {
    const reply = (await callJson({
      url: `${API}/models`,
      headers: { authorization: `Bearer ${apiKey}` },
      signal,
      classify,
    })) as GroqModels | null;
    return (reply?.data ?? []).filter((model) => model.active !== false).map(({ id }) => ({ id, name: id }));
  },

  async generate(request) {
    const reply = (await withOptionalSettings((useSettings) =>
      callJson({
        url: `${API}/chat/completions`,
        headers: { authorization: `Bearer ${request.apiKey}` },
        signal: request.signal,
        body: {
          model: request.model,
          messages: [
            ...(request.system ? [{ role: "system", content: request.system }] : []),
            { role: "user", content: request.prompt },
          ],
          max_completion_tokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
          ...(useSettings && { reasoning_effort: "low", include_reasoning: false }),
        },
        classify,
      }),
    )) as GroqReply | null;

    const choice = reply?.choices?.[0];
    // Some models write their thinking into the answer.
    const text = choice?.message?.content?.replace(/^\s*<think>[\s\S]*?<\/think>/, "").trim();
    if (choice?.finish_reason === "content_filter") throw new AiError("blocked");
    if (!text || choice?.finish_reason === "length") throw new AiError("incomplete");
    return {
      text,
      inputTokens: reply?.usage?.prompt_tokens ?? 0,
      outputTokens: reply?.usage?.completion_tokens ?? 0,
    };
  },
};
