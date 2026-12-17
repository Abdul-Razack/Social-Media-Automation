import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/server";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignupPage() {
  if (await getUser()) redirect("/");
  return <SignupForm />;
}
