import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

const API_URL = process.env.API_URL ?? "http://127.0.0.1:4000";

export interface User {
  id: string;
  name: string;
  email: string;
  timeZone: string;
  plan: string;
}

export interface Connection {
  id: string;
  provider: string;
  label: string;
  secretHint: string;
  status: "untested" | "working" | "failed";
  /** Why the last call failed, in plain words. */
  problem: string | null;
  createdAt: string;
}

/** Reads from the backend as the signed-in visitor. Returns null when logged out. */
async function read<T>(path: string): Promise<T | null> {
  // Pass on the visitor's address, or everyone would share one rate limit.
  const visitor = (await headers()).get("x-forwarded-for");
  const response = await fetch(`${API_URL}${path}`, {
    headers: {
      cookie: (await cookies()).toString(),
      ...(visitor && { "x-forwarded-for": visitor }),
    },
    cache: "no-store",
  });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`The backend answered ${response.status} for ${path}`);
  return (await response.json()) as T;
}

export const getUser = cache(async () => (await read<{ user: User }>("/api/me"))?.user ?? null);

export async function requireUser() {
  return (await getUser()) ?? redirect("/login");
}

export async function getConnections() {
  const data = await read<{ connections: Connection[] }>("/api/connections");
  return data?.connections ?? redirect("/login");
}
