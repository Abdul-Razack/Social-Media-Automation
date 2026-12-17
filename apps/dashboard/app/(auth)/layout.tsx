import type { ReactNode } from "react";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-sm content-center gap-6 px-5 py-10">
      <p className="text-sm font-semibold text-accent">Social Automation</p>
      {children}
    </main>
  );
}
