import type { Metadata } from "next";
import { getPreferences } from "@/lib/server";
import { StyleForm } from "./style-form";

export const metadata: Metadata = { title: "Writing style" };

export default async function StylePage() {
  const { values, limits } = await getPreferences();
  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Writing style</h1>
        <p className="max-w-prose text-muted">
          Every new draft follows this. Drafts you already have stay as they are until you rewrite them.
        </p>
      </div>
      <StyleForm values={values} limits={limits} />
    </>
  );
}
