import type { Metadata } from "next";
import { StyleForm } from "@/components/style-form";
import { getPreferences } from "@/lib/server";

export const metadata: Metadata = { title: "Writing style" };

export default async function StylePage() {
  const { values, limits } = await getPreferences();
  return <StyleForm values={values} limits={limits} />;
}
