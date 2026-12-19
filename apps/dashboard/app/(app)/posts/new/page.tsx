import type { Metadata } from "next";
import Link from "next/link";
import { CreatePosts } from "@/components/create-posts";
import { Icon } from "@/components/icons";
import { ButtonLink, EmptyState } from "@/components/ui";
import { getConnections, getPosts, getSearchKey, getSources, getTopics } from "@/lib/server";

export const metadata: Metadata = { title: "Create posts" };

export default async function CreatePostsPage() {
  const [{ sources }, connections, drafts, topics, webKey] = await Promise.all([
    getSources(),
    getConnections(),
    getPosts({ status: "draft" }),
    getTopics(),
    getSearchKey(),
  ]);
  const ready = connections.length > 0 && sources.length > 0;

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6">
      <div className="grid gap-3">
        <Link href="/posts" className="flex w-fit items-center gap-1 text-sm text-muted hover:text-ink">
          <Icon name="chevronLeft" className="size-4" /> Posts
        </Link>
        <div className="grid gap-1.5">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[1.7rem]">Create posts</h1>
          <p className="text-muted">Choose what each post is about and how it should sound. You read every draft before anything goes out.</p>
        </div>
      </div>

      {!ready ? (
        <EmptyState icon="sparkles" title="Finish setup first" action={<ButtonLink href="/setup">Go to setup</ButtonLink>}>
          Posts are written with your AI key, from your sources. Add both, then come back here.
        </EmptyState>
      ) : (
        <CreatePosts
          sources={sources.map(({ id, name }) => ({ id, name }))}
          initialTopics={topics}
          maxBatch={drafts.maxBatch}
          hasWebKey={webKey !== null}
        />
      )}
    </div>
  );
}
