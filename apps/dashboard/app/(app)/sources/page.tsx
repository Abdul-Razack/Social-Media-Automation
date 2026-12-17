import type { Metadata } from "next";
import { getItems, getSources, requireUser } from "@/lib/server";
import { AddSource } from "./add-source";
import { ItemList } from "./item-list";
import { SourceList } from "./source-list";

export const metadata: Metadata = { title: "Sources" };

export default async function SourcesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const [user, { sources, limits }] = await Promise.all([requireUser(), getSources()]);
  // Anything odd in the address falls back to the first page of everything.
  const selected = sources.find((source) => source.id === query.source)?.id;
  const page = Math.min(Math.max(Math.trunc(Number(query.page)) || 1, 1), 1000);
  const { items, hasMore } = await getItems({ source: selected, page });

  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Sources</h1>
        <p className="max-w-prose text-muted">
          Your posts are written from these. Each one is checked for new items on its own, and only public
          pages and repos are read.
        </p>
      </div>
      <SourceList sources={sources} limits={limits} />
      <AddSource limits={limits} />
      {sources.length > 0 && (
        <ItemList
          items={items}
          sources={sources}
          selected={selected}
          page={page}
          hasMore={hasMore}
          timeZone={user.timeZone}
        />
      )}
    </>
  );
}
