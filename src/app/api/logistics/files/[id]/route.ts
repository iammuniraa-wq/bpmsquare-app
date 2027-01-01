import { NextResponse, type NextRequest } from "next/server";
import { bad, guard, isUuid } from "@/lib/logistics/server";
import { FILE_BUCKET } from "@/lib/logistics/files";
import { isOwnStoragePath } from "@/lib/storagePath";

/** Sends the browser to a link that lasts five minutes, after checking the row is this workspace's. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data } = await ctx.admin.from("logistics_files").select("storage_path, file_name").eq("id", id).eq("tenant_id", ctx.tenantId).maybeSingle();
  const row = data as { storage_path: string; file_name: string | null } | null;
  if (!row || !isOwnStoragePath(row.storage_path, ctx.tenantId)) return bad("Not found", 404);
  const signed = await ctx.admin.storage.from(FILE_BUCKET).createSignedUrl(row.storage_path, 300);
  if (!signed.data?.signedUrl) return bad("Could not open the file", 502);
  return NextResponse.redirect(signed.data.signedUrl);
}
