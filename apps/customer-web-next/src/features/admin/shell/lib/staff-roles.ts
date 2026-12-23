import type { NextRequest } from "next/server";
import { authenticatedApiFetch } from "@/shared/lib/server-api";

const field = (value: unknown, name: string): unknown =>
  value && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined;

/** The signed-in person's roles from Auth, in capitals, or null when Auth did not say. Only for hints to the page: each API makes its own check. */
export async function staffRoles(request: NextRequest): Promise<string[] | null> {
  try {
    const me = await authenticatedApiFetch(request, "/auth/me", {}, 5_000, 64 * 1024);
    const body: unknown = me.ok ? await me.json().catch(() => null) : null;
    const roles = field(field(body, "identity") ?? body, "roles");
    return Array.isArray(roles) ? roles.filter(role => typeof role === "string").map(role => role.trim().toUpperCase()) : null;
  } catch {
    return null;
  }
}
