import Link from "next/link";
import { getConnections, requireUser } from "@/lib/server";

const upcoming = [
  "Add GitHub repos and internet sources",
  "Set your writing style",
  "Review a week of drafts",
  "Connect LinkedIn, Instagram, Facebook and YouTube",
];

export default async function OverviewPage() {
  const [user, connections] = await Promise.all([requireUser(), getConnections()]);
  const hasKey = connections.length > 0;

  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Welcome, {user.name}</h1>
        <p className="text-muted">Get set up, and your posts will start here.</p>
      </div>
      <ol className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4">
          <span className="font-medium">Add your AI key</span>
          <span className="text-sm text-muted">{hasKey ? "Done" : "Writes your drafts"}</span>
          <Link href="/connections" className="ml-auto text-sm text-accent underline underline-offset-4">
            {hasKey ? "View connections" : "Add a key"}
          </Link>
        </li>
        {upcoming.map((step) => (
          <li key={step} className="flex flex-wrap items-center gap-x-4 px-4 py-4 text-muted">
            <span>{step}</span>
            <span className="ml-auto text-sm">Coming soon</span>
          </li>
        ))}
      </ol>
    </>
  );
}
