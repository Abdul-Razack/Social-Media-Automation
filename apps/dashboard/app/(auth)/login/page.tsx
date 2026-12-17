import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/server";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if (await getUser()) redirect("/");
  return <LoginForm passwordChanged={(await searchParams).reset === "done"} />;
}
