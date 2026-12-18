export const SOURCE_ERROR_MESSAGES = {
  bad_address: "That link doesn't look right. Copy it from your browser's address bar.",
  not_allowed: "That address can't be used as a source.",
  not_found: "Nothing was found at that link. Check it, and make sure it's public.",
  refused: "That site doesn't let apps read this page.",
  robots: "That site asks apps not to read this page, so we don't.",
  no_feed: "No feed was found there. Paste the RSS link, or add it as one web page.",
  no_article: "No readable article was found on that page.",
  not_text: "That link isn't a web page or feed.",
  too_large: "That page is too large to read.",
  repo_not_found: "No repo was found at that link. If it's private, save a GitHub token that can read it.",
  empty_repo: "That repo has nothing to read yet.",
  rate_limited: "We've read too much from that site for now. We'll try again later.",
  unavailable: "That site isn't answering right now. We'll try again later.",
} as const;

export type SourceErrorKind = keyof typeof SOURCE_ERROR_MESSAGES;

export class SourceError extends Error {
  override name = "SourceError";
  constructor(readonly kind: SourceErrorKind) {
    super(SOURCE_ERROR_MESSAGES[kind]);
  }
}
