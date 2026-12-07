import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/lib/inbox/server";
import { poAccess } from "@/lib/sales/customerPoAccess";
import { isOwnStoragePath } from "@/lib/storagePath";
import { ATTACHMENT_BUCKET } from "@/lib/inbox/server";

// GET /api/customer-pos/[id]/file  a short-lived signed link to the PO's file (private bucket, never a public URL).
// Behind the Pipeline module and workcenter; the PO row and its file path are both checked against THIS workspace.

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await poAccess(false);
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { data } = await ctx.admin.from("customer_pos").select("file_name, storage_path").eq("id", id).eq("tenant_id", ctx.tenantId).maybeSingle();
    const po = data as { file_name: string | null; storage_path: string | null } | null;
    if (!po || !isOwnStoragePath(po.storage_path, ctx.tenantId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { data: signed, error } = await ctx.admin.storage.from(ATTACHMENT_BUCKET).createSignedUrl(po.storage_path, 60, { download: po.file_name ?? "customer-po" });
    if (error || !signed) return NextResponse.json({ error: "The file could not be opened." }, { status: 500 });
    return NextResponse.json({ url: signed.signedUrl, name: po.file_name });
  } catch (e) {
    return errorResponse(e);
  }
}
