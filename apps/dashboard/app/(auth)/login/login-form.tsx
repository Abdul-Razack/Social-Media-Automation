"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Field, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";

export function LoginForm({ passwordChanged }: { passwordChanged: boolean }) {
  const router = useRouter();
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    await api("POST", "/api/auth/sign-in/email", {
      email: form.get("email"),
      password: form.get("password"),
    });
    router.replace("/");
    router.refresh();
  });

  return (
    <>
      <h1 className="text-2xl font-semibold">Log in</h1>
      {passwordChanged && <Notice tone="info">Your password is changed. Log in with the new one.</Notice>}
      <form method="post" onSubmit={onSubmit} className="grid gap-4">
        <Field id="email" label="Email" type="email" autoComplete="email" required />
        <Field id="password" label="Password" type="password" autoComplete="current-password" required />
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" disabled={busy}>
          {busy ? "Logging in…" : "Log in"}
        </Button>
      </form>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <Link href="/signup" className="text-accent underline underline-offset-4">
          Create an account
        </Link>
        <Link href="/forgot-password" className="text-muted underline underline-offset-4">
          Forgot password?
        </Link>
      </div>
    </>
  );
}
