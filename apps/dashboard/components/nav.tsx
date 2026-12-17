"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";

const links = [
  { href: "/", label: "Overview" },
  { href: "/plan", label: "Plan" },
  { href: "/review", label: "Review" },
  { href: "/drafts", label: "Drafts" },
  { href: "/schedule", label: "Schedule" },
  { href: "/sources", label: "Sources" },
  { href: "/style", label: "Style" },
  { href: "/connections", label: "Connections" },
];

export function Nav({ email }: { email: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  async function logOut() {
    try {
      await api("POST", "/api/auth/sign-out", {});
      router.replace("/login");
      router.refresh();
    } catch {
      setFailed(true);
    }
  }

  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
        <p className="text-sm font-semibold text-accent">Social Automation</p>
        <nav aria-label="Main" className="-mx-3 flex flex-wrap gap-1 sm:mx-0">
          {links.map(({ href, label }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`rounded-md px-3 py-2 text-sm ${active ? "bg-accent-soft font-medium" : "text-muted hover:text-ink"}`}
              >
                {label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-3 text-sm">
          <span title={email} className="truncate text-muted sm:max-w-32">
            {email}
          </span>
          <button type="button" onClick={logOut} className="py-2 underline underline-offset-4">
            {failed ? "Try again" : "Log out"}
          </button>
        </div>
      </div>
    </header>
  );
}
