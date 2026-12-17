"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Field, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    await api("POST", "/api/auth/request-password-reset", {
      email: form.get("email"),
      redirectTo: "/reset-password",
    });
    setSent(true);
  });

  return (
    <>
      <h1 className="text-2xl font-semibold">Reset your password</h1>
      {sent ? (
        <Notice tone="info">
          If that email has an account, a reset link is on its way. The link works for 1 hour.
        </Notice>
      ) : (
        <form method="post" onSubmit={onSubmit} className="grid gap-4">
          <Field id="email" label="Email" type="email" autoComplete="email" required />
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" disabled={busy}>
            {busy ? "Sending…" : "Send reset link"}
          </Button>
        </form>
      )}
      <Link href="/login" className="text-sm text-accent underline underline-offset-4">
        Back to log in
      </Link>
    </>
  );
}
