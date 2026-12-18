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
    router.replace("/setup");
    router.refresh();
  });

  return (
    <>
      <div className="grid gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
        <p className="text-sm text-muted">Set up takes about five minutes.</p>
      </div>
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
        <Link href="/login" className="font-medium text-accent hover:underline">
          Log in
        </Link>
      </p>
    </>
  );
}
