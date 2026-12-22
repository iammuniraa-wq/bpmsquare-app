import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, getAuthUser } from "@/lib/supabase-server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getTenant } from "@/lib/tenant";
import { cleanPoCommercial, erpOwnedChanges, PO_ERP_OWNED } from "@/lib/purchaseOrders/commercial";
import { poLinkProblem } from "@/lib/purchaseOrders/links";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  const { id } = await params;
  const [{ data: po, error }, { data: lines }] = await Promise.all([
    supabase.from("purchase_orders").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle(),
    supabase.from("purchase_order_lines").select("*").eq("po_id", id).order("sl_no"),
  ]);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!po) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ...po, lines: lines ?? [] });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  const { id } = await params;
  const body = await request.json();

  // status here is header-level transitions only (draft -> sent / cancelled); "partially_received"
  // and "received" are only ever set by the /receive endpoint based on actual received quantities.
  if (body.status && !["draft", "sent", "cancelled"].includes(body.status)) {
    return NextResponse.json({ error: "status must be one of: draft, sent, cancelled" }, { status: 400 });
  }

  const allowed = ["notes", "terms", "order_date", "expected_date", "status", "custom_data"];
  const patch: Record<string, unknown> = {};
  for (const key of allowed) if (key in body) patch[key] = body[key];
  const commercial = cleanPoCommercial(body);
  if (!commercial.ok) return NextResponse.json({ error: commercial.error }, { status: 400 });
  const linkProblem = await poLinkProblem(supabase, tenantId, (await getTenant())?.config, commercial.patch);
  if (linkProblem) return NextResponse.json({ error: linkProblem }, { status: 422 });
  Object.assign(patch, commercial.patch);

  const { data: before } = await supabase
    .from("purchase_orders")
    .select("*")
    .eq("id", id).eq("tenant_id", tenantId).maybeSingle();

  if (before?.source === "d365") {
    const owned = erpOwnedChanges(before as Record<string, unknown>, patch);
    if (owned.length > 0) return NextResponse.json({ error: "This order comes from Dynamics 365. Change it there." }, { status: 409 });
    for (const key of PO_ERP_OWNED) delete patch[key];
  }

  const { data, error } = await supabase
    .from("purchase_orders")
    .update(patch)
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const user = await getAuthUser();
  const changes = diffForLog("purchase_orders", (before as Record<string, unknown>) ?? {}, patch);
  if (changes.length > 0) {
    await logChange(supabase, {
      tenantId, objectType: "purchase_orders", objectId: id, objectLabel: (data as { ref?: string }).ref ?? null,
      action: "update", actorId: user?.id, actorEmail: user?.email, changes,
    });
  }

  return NextResponse.json(data);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  const { id } = await params;
  const { data: po } = await supabase.from("purchase_orders").select("ref, status").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!po) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (po.status !== "draft") {
    return NextResponse.json({ error: "Only draft purchase orders can be deleted" }, { status: 409 });
  }

  const { error } = await supabase.from("purchase_orders").delete().eq("id", id).eq("tenant_id", tenantId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const user = await getAuthUser();
  await logChange(supabase, {
    tenantId, objectType: "purchase_orders", objectId: id, objectLabel: po.ref,
    action: "delete", actorId: user?.id, actorEmail: user?.email,
  });

  return new NextResponse(null, { status: 204 });
}
