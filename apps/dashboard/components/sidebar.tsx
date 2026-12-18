"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Avatar } from "@/components/ui";
import { api } from "@/lib/api";

const links: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/posts", label: "Posts", icon: "posts" },
  { href: "/calendar", label: "Calendar", icon: "calendar" },
  { href: "/sources", label: "Sources", icon: "sources" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

export function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
      <span className="grid size-8 place-items-center rounded-lg bg-accent text-on-accent shadow-card">
        <Icon name="sparkles" className="size-[1.1rem]" />
      </span>
      Social Automation
    </Link>
  );
}

export function Sidebar({ name, email, waiting }: { name: string; email: string; waiting: string | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  // A new page closes the menu on a phone.
  useEffect(() => setOpen(false), [pathname]);

  async function logOut() {
    try {
      await api("POST", "/api/auth/sign-out", {});
      router.replace("/login");
      router.refresh();
    } catch {
      setFailed(true);
    }
  }

  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

  return (
    <aside className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur lg:h-dvh lg:border-r lg:border-b-0 lg:bg-surface">
      <div className="flex h-full flex-col lg:px-4 lg:py-5">
        <div className="flex items-center justify-between px-5 py-3 lg:px-2 lg:py-0">
          <Brand />
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-controls="main-menu"
            className="grid size-10 place-items-center rounded-lg text-muted hover:bg-subtle lg:hidden"
          >
            <Icon name={open ? "close" : "menu"} className="size-5" />
            <span className="sr-only">Menu</span>
          </button>
        </div>

        <div id="main-menu" className={`${open ? "flex" : "hidden"} flex-1 flex-col px-3 pb-4 lg:mt-8 lg:flex lg:px-0 lg:pb-0`}>
          <nav aria-label="Main" className="grid gap-1">
            {links.map(({ href, label, icon }) => {
              const active = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active ? "bg-accent-soft text-accent" : "text-muted hover:bg-subtle hover:text-ink"
                  }`}
                >
                  <Icon name={icon} className="size-[1.1rem]" />
                  {label}
                  {href === "/posts" && waiting && (
                    <span className="ml-auto rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-on-accent">
                      {waiting}
                      <span className="sr-only"> waiting for you</span>
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="mt-6 flex items-center gap-3 border-t border-line pt-4 lg:mt-auto">
            <Avatar name={name} />
            <div className="grid min-w-0 flex-1">
              <span className="truncate text-sm font-medium">{name}</span>
              <span title={email} className="truncate text-xs text-muted">
                {email}
              </span>
            </div>
            <button
              type="button"
              onClick={logOut}
              title={failed ? "Try again" : "Log out"}
              className="grid size-9 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-ink"
            >
              <Icon name="logout" />
              <span className="sr-only">{failed ? "Log out didn't work. Try again" : "Log out"}</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
