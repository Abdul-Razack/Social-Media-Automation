import { ButtonLink } from "@/components/ui";

/** Leads to the page for writing new posts, or to setup when something is missing. */
export function WriteDrafts({ ready, variant = "primary" }: { ready: boolean; variant?: "primary" | "quiet" }) {
  return ready ? (
    <ButtonLink href="/posts/new" variant={variant} icon="sparkles">
      Create posts
    </ButtonLink>
  ) : (
    <ButtonLink href="/setup" variant={variant} icon="sparkles">
      Finish setup to write drafts
    </ButtonLink>
  );
}
