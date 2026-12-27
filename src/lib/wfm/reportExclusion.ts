import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

// "Leave out of attendance reports" (employees.exclude_from_reports, migration 0294; owner decision 2026-12-27): the
// product's own support staff sit in a client's workspace as employees, and must not show in that client's attendance
// figures. Every report builder asks this one function who to leave out.
//
// It fails open: a missing column (42703, migration pending) or any other error leaves NOBODY out. A report that
// shows a support login by mistake is a nuisance; one that drops everyone is wrong.

export async function reportExcludedIds(admin: SupabaseClient, tenantId: string): Promise<Set<string>> {
  try {
    const { data, error } = await admin
      .from("employees").select("id")
      .eq("tenant_id", tenantId)
      .eq("exclude_from_reports", true)
      .limit(1000);
    if (error) {
      if (error.code !== "42703") console.error("report exclusion read failed:", error.message);
      return new Set();
    }
    return new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
  } catch (e) {
    console.error("report exclusion read failed:", (e as Error).message);
    return new Set();
  }
}

/** PostgREST `not in` filter value for a set of ids, or null when nobody is left out. */
export function notInList(ids: Set<string>): string | null {
  return ids.size ? `(${[...ids].join(",")})` : null;
}
