"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Field, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";

export function SignupForm() {
  const router = useRouter();
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    await api("POST", "/api/auth/sign-up/email", {
      name: form.get("name"),
      email: form.get("email"),
      password: form.get("password"),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    router.replace("/");
    router.refresh();
  });

  return (
    <>
      <h1 className="text-2xl font-semibold">Create an account</h1>
      <form method="post" onSubmit={onSubmit} className="grid gap-4">
        <Field id="name" label="Name" autoComplete="name" maxLength={80} required />
        <Field id="email" label="Email" type="email" autoComplete="email" required />
        <Field
          id="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          maxLength={128}
          hint="At least 10 characters."
          required
        />
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" disabled={busy}>
          {busy ? "Creating account…" : "Create account"}
        </Button>
      </form>
      <p className="text-sm text-muted">
        Already have an account?{" "}
        <Link href="/login" className="text-accent underline underline-offset-4">
          Log in
        </Link>
      </p>
    </>
  );
}
