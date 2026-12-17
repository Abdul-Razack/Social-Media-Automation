"use client";

import { Button, Notice } from "@/components/ui";

export default function ErrorPage() {
  return (
    <main className="mx-auto grid max-w-sm gap-4 px-5 py-16">
      <h1 className="text-2xl font-semibold">This page didn't load</h1>
      <Notice tone="error">The server isn't answering. Wait a moment, then try again.</Notice>
      <Button onClick={() => window.location.reload()}>Try again</Button>
    </main>
  );
}
