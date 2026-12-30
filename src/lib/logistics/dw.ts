import "server-only";
import { NextResponse } from "next/server";
import { createAdminSupabase, getAuthUser, requireTenantUser } from "@/lib/supabase-server";

/** Who is calling a Data Workbench route of Logistics. Writes need a workspace admin and go through the service role. */
export async function dwCaller(): Promise<NextResponse | { supabase: Awaited<ReturnType<typeof requireTenantUser>>["supabase"]; tenantId: string; userId: string; role: string }> {
  try {
    const { supabase, tenantId, userId, role } = await requireTenantUser();
    return { supabase, tenantId, userId, role };
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
}

export const adminOnly = () => NextResponse.json({ error: "Only a workspace admin can load this" }, { status: 403 });

export async function writer() {
  const user = await getAuthUser();
  return { admin: createAdminSupabase(), actorId: user?.id, actorEmail: user?.email };
}
