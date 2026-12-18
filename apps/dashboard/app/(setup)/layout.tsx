import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Brand } from "@/components/sidebar";
import { requireUser } from "@/lib/server";
import Link from "next/link";

export default async function SetupLayout({ children }: { children: ReactNode }) {
  await requireUser();
  return (
    <div className="min-h-dvh bg-[radial-gradient(60rem_30rem_at_50%_-10rem,var(--accent-soft),transparent)]">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5 sm:px-8">
        <Brand />
        <Link href="/" className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-muted hover:bg-subtle hover:text-ink">
          Exit setup <Icon name="close" />
        </Link>
      </header>
      <main className="mx-auto grid max-w-5xl gap-8 px-5 pt-4 pb-16 sm:px-8">{children}</main>
    </div>
  );
}
