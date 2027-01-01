import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard } from "@/lib/logistics/server";
import { loadDelivery } from "@/lib/logistics/deliveryServer";
import { saveFile } from "@/lib/logistics/fileServer";

// Proof of delivery: who received it, a signature drawn on the screen, up to four photos. Saving it closes the delivery.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId } = ctx;
  const row = await loadDelivery(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  if (row.status !== "shipped") return bad("Ship it first", 409);
  const form = await req.formData().catch(() => null);
  if (!form) return bad("Nothing to save");
  const name = String(form.get("name") ?? "").trim().slice(0, 100);
  if (!name) return bad("Who received it?");
  const signature = form.get("signature");
  const photos = form.getAll("photo").filter((p): p is File => p instanceof File).slice(0, 4);
  const files = [...(signature instanceof File ? [{ file: signature, kind: "pod_signature" as const }] : []), ...photos.map((file) => ({ file, kind: "pod_photo" as const }))];
  for (const f of files) {
    const saved = await saveFile(ctx, { object_type: "delivery", object_id: row.id, kind: f.kind, name: f.file.name, bytes: new Uint8Array(await f.file.arrayBuffer()) });
    if ("res" in saved) return saved.res;
  }
  const now = new Date().toISOString();
  const { error } = await admin.from("deliveries")
    .update({ status: "delivered", delivered_at: now, pod_name: name, pod_note: String(form.get("note") ?? "").trim().slice(0, 500) || null, updated_at: now })
    .eq("id", row.id).eq("tenant_id", tenantId).eq("status", "shipped");
  if (error) return dbFailure(error);
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "deliveries", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: "status", from: "shipped", to: "delivered" }, { field: "Received by", from: null, to: name }] });
  return NextResponse.json({ ok: true });
}
