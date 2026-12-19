import type { Metadata } from "next";
import { AddSource } from "@/components/sources/add-source";
import { FindContent } from "@/components/sources/find-content";
import { GithubTokenCard } from "@/components/sources/github-token";
import { ItemList } from "@/components/sources/item-list";
import { SourceList } from "@/components/sources/source-list";
import { PageHeader } from "@/components/ui";
import { getGithubToken, getItems, getSearchKey, getSources, requireUser } from "@/lib/server";

export const metadata: Metadata = { title: "Sources" };

export default async function SourcesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const [user, { sources, limits }, githubToken, searchKey] = await Promise.all([
    requireUser(), getSources(), getGithubToken(), getSearchKey(),
  ]);
  // Anything odd in the address falls back to the first page of everything.
  const selected = sources.find((source) => source.id === query.source)?.id;
  const page = Math.min(Math.max(Math.trunc(Number(query.page)) || 1, 1), 1000);
  const { items, hasMore } = await getItems({ source: selected, page });
  const itemCount = sources.reduce((total, source) => total + source.itemCount, 0);

  return (
    <>
      <PageHeader
        title="Sources"
        description={
          sources.length > 0
            ? `${sources.length} ${sources.length === 1 ? "source" : "sources"} with ${itemCount} ${itemCount === 1 ? "item" : "items"} to post about. Each one is checked for new items on its own.`
            : "Your posts are written from these: public web pages, and your GitHub repos."
        }
      />
      <FindContent searchKey={searchKey} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <SourceList sources={sources} limits={limits} />
        <div className="grid gap-6">
          <AddSource limits={limits} />
          <GithubTokenCard
            token={githubToken}
            added={sources.filter((source) => source.type === "github").map((source) => source.address.replace(/^https:\/\/github\.com\//i, ""))}
          />
        </div>
      </div>
      {sources.length > 0 && (
        <ItemList items={items} sources={sources} selected={selected} page={page} hasMore={hasMore} timeZone={user.timeZone} />
      )}
    </>
  );
}
