import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard, isUuid, ownsRow } from "@/lib/logistics/server";
import { saveFile } from "@/lib/logistics/fileServer";
import { FILE_KINDS, FILE_OBJECTS, type FileKind, type FileObject } from "@/lib/logistics/files";

const readObject = (t: unknown): FileObject | null => (typeof t === "string" && t in FILE_OBJECTS ? (t as FileObject) : null);

export async function GET(req: NextRequest) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const url = new URL(req.url);
  const type = readObject(url.searchParams.get("object_type"));
  const id = url.searchParams.get("object_id");
  if (!type || !isUuid(id)) return bad("Not found", 404);
  const { data, error } = await ctx.supabase.from("logistics_files").select("id, kind, file_name, mime, created_at").eq("tenant_id", ctx.tenantId).eq("object_type", type).eq("object_id", id).order("created_at");
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [] });
}

export async function POST(req: NextRequest) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const type = readObject(form?.get("object_type"));
  const id = String(form?.get("object_id") ?? "");
  const kind = FILE_KINDS.find((k) => k === form?.get("kind")) as FileKind | undefined;
  if (!form || !(file instanceof File) || !type || !kind) return bad("Choose a file");
  if (!(await ownsRow(ctx.admin, ctx.tenantId, FILE_OBJECTS[type], id))) return bad("Not found", 404);
  const saved = await saveFile(ctx, { object_type: type, object_id: id, kind, name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  if ("res" in saved) return saved.res;
  const user = await getAuthUser();
  await logChange(ctx.admin, { tenantId: ctx.tenantId, objectType: FILE_OBJECTS[type], objectId: id, objectLabel: saved.name, action: "update", actorId: ctx.userId, actorEmail: user?.email, changes: [{ field: "File added", from: null, to: saved.name }] });
  return NextResponse.json({ id: saved.id }, { status: 201 });
}
