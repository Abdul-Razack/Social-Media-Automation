import type { Metadata } from "next";
import Link from "next/link";
import { Notice } from "@/components/ui";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const { token, error } = await searchParams;
  if (error || typeof token !== "string") {
    return (
      <>
        <h1 className="text-2xl font-semibold">This link doesn't work</h1>
        <Notice tone="error">The reset link is too old or was already used.</Notice>
        <Link href="/forgot-password" className="text-sm text-accent underline underline-offset-4">
          Get a new link
        </Link>
      </>
    );
  }
  return <ResetForm token={token} />;
}
