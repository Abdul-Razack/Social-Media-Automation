import type { Metadata } from "next";
import { SocialAccounts } from "@/components/accounts/social-accounts";
import { getAccounts } from "@/lib/server";

export const metadata: Metadata = { title: "Social accounts" };

const single = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [query, accounts] = await Promise.all([searchParams, getAccounts()]);
  const result = single(query.result);
  return <SocialAccounts {...accounts} result={result ? { gateway: single(query.gateway), result } : undefined} />;
}
