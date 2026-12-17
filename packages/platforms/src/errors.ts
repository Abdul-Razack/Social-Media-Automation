export const PLATFORM_ERROR_MESSAGES = {
  reconnect: "This account needs to be connected again.",
  no_access: "The account didn't allow this. Connect it again, and leave every permission switched on.",
  no_accounts: "No account to post to was found.",
  rejected: "The platform didn't accept this post.",
  limit: "This account has reached a limit for now.",
  unavailable: "The platform isn't answering right now.",
  unconfirmed: "We couldn't confirm that this was posted. Look at the account before you try again.",
  needs_public_address:
    "Instagram only takes images from a public web address, and this server doesn't have one yet. Choose video for this account.",
} as const;

export type PlatformErrorKind = keyof typeof PLATFORM_ERROR_MESSAGES;

/**
 * Carries our own words. `detail` is only for text a platform wrote for its
 * users, such as "LinkedIn posts cannot exceed 3000 characters".
 */
export class PlatformError extends Error {
  override name = "PlatformError";
  readonly detail?: string;
  /** The request may have worked even though no clear answer came back. */
  readonly maybeSent: boolean;
  readonly retryAfterMs?: number;

  constructor(
    readonly kind: PlatformErrorKind,
    options: { detail?: string | null; maybeSent?: boolean; retryAfterMs?: number } = {},
  ) {
    const detail = options.detail?.replace(/\s+/g, " ").trim().slice(0, 300) || undefined;
    super([PLATFORM_ERROR_MESSAGES[kind], detail].filter(Boolean).join(" "));
    this.detail = detail;
    this.maybeSent = options.maybeSent ?? false;
    this.retryAfterMs = options.retryAfterMs;
  }

  /** Trying again later can help. */
  get isTemporary() {
    return this.kind === "unavailable" || this.kind === "limit";
  }
}
