import type { ReactNode } from "react";
import { Sidebar } from "@/components/sidebar";
import { getOpenPosts, requireUser } from "@/lib/server";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const [user, open] = await Promise.all([requireUser(), getOpenPosts()]);
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <Sidebar name={user.name} email={user.email} waiting={open.count} />
      <main className="min-w-0 px-5 py-8 sm:px-8 lg:px-12 lg:py-10">
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-8">{children}</div>
      </main>
    </div>
  );
}
