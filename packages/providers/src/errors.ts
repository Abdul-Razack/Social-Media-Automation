export const AI_ERROR_MESSAGES = {
  invalid_key: "The provider doesn't accept this key. Copy it again, or create a new one.",
  no_access: "This key isn't allowed to use the model. Check your account with the provider.",
  quota: "This key has used up its limit or credit for now.",
  rate_limited: "Too many requests to this provider right now. Wait a minute, then try again.",
  model_unavailable: "The provider no longer offers the model we use. We need to update it.",
  blocked: "The provider refused to write this because of its content rules.",
  incomplete: "The provider stopped before finishing the text.",
  unavailable: "The provider isn't answering right now. Try again in a few minutes.",
  bad_request: "The provider couldn't handle this request.",
} as const;

export type AiErrorKind = keyof typeof AI_ERROR_MESSAGES;

/**
 * Carries our own message only. Provider replies can repeat part of the key,
 * so their text never goes into errors, logs or the browser.
 */
export class AiError extends Error {
  override name = "AiError";
  constructor(
    readonly kind: AiErrorKind,
    readonly httpStatus?: number,
  ) {
    super(AI_ERROR_MESSAGES[kind]);
  }
}

/** The provider recognised the key, even though this request didn't succeed. */
export const keyWasAccepted = (kind: AiErrorKind) => kind === "rate_limited" || kind === "quota";
