import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import { resolvePermissions } from "@/lib/permissions";
import { actionsEnabled } from "@/lib/actions/registry";
import { pressBidCard } from "@/lib/assistant/technical/press";

// POST /api/ai/act/technical { card_id, token, values } -- the press of one of the assistant's technical-bid cards (add a requirement, assign
// lines, change a requirement). It is the only place those cards write, through the same server functions the screens use, on the caller's
// own session. Tenant, user and permissions come from the session; the token only proves which card this was and what it was drawn from.
export async function POST(request: NextRequest) {
  let supabase, tenantId, userId, role;
  try {
    ({ supabase, tenantId, userId, role } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  const [perms, { data: tenant }] = await Promise.all([
    resolvePermissions(supabase, tenantId, userId, role),
    supabase.from("tenants").select("features").eq("id", tenantId).maybeSingle(),
  ]);
  const features = (tenant?.features ?? {}) as Record<string, boolean | undefined>;
  if (!actionsEnabled(features) || features.technical_bid !== true) return NextResponse.json({ error: "The assistant cannot make changes in this workspace." }, { status: 403 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Nothing to confirm." }, { status: 400 });

  const out = await pressBidCard({ admin: createAdminSupabase(), tenantId, userId, perms, features }, body);
  return NextResponse.json(out.body, { status: out.status });
}
