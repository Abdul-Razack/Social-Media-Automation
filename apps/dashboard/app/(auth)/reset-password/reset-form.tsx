"use client";

import { useRouter } from "next/navigation";
import { Button, Field, Notice } from "@/components/ui";
import { useSubmit } from "@/components/use-submit";
import { api } from "@/lib/api";

export function ResetForm({ token }: { token: string }) {
  const router = useRouter();
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    await api("POST", "/api/auth/reset-password", { token, newPassword: form.get("password") });
    router.replace("/login?reset=done");
  });

  return (
    <>
      <h1 className="text-2xl font-semibold">Choose a new password</h1>
      <form method="post" onSubmit={onSubmit} className="grid gap-4">
        <Field
          id="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          maxLength={128}
          hint="At least 10 characters. This logs you out everywhere else."
          required
        />
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save new password"}
        </Button>
      </form>
    </>
  );
}
