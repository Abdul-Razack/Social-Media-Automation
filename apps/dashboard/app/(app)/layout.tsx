import type { ReactNode } from "react";
import { Nav } from "@/components/nav";
import { requireUser } from "@/lib/server";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  return (
    <>
      <Nav email={user.email} />
      <main className="mx-auto grid max-w-4xl grid-cols-1 gap-8 px-5 py-8">{children}</main>
    </>
  );
}
