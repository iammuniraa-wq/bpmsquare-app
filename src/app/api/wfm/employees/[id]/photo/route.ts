import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { requireWfm, type WfmContext } from "@/lib/wfm/server";
import { resolveWfmScope } from "@/lib/wfm/scope";
import { logChange } from "@/lib/changeLog";
import {
  canManagePhoto, canViewPhoto, PhotoError, readProfilePhoto, removeProfilePhoto, storeProfilePhoto, MAX_PHOTO_BYTES,
} from "@/lib/wfm/profilePhoto";

// An employee's optional profile photo. Never the face-match reference: this route must not import lib/wfm/face*
// (profilePhoto.guard.test.ts). Self-upload needs no approval (owner decision 2026-12-27).

export const maxDuration = 30;

type Params = { params: Promise<{ id: string }> };
const NOT_FOUND = () => NextResponse.json({ error: "Not found" }, { status: 404 });

async function load(id: string): Promise<{ ctx: WfmContext; name: string } | NextResponse> {
  let ctx: WfmContext;
  try {
    ctx = await requireWfm();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { data: emp } = await createAdminSupabase()
    .from("employees").select("id, first_name, last_name")
    .eq("id", id).eq("tenant_id", ctx.tenantId).maybeSingle();
  if (!emp) return NOT_FOUND();
  return { ctx, name: [emp.first_name, emp.last_name].filter(Boolean).join(" ") };
}

async function scopeFor(ctx: WfmContext) {
  return ctx.isSupervisor && ctx.role !== "admin" ? resolveWfmScope(ctx) : null;
}

export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const loaded = await load(id);
  if (loaded instanceof NextResponse) return loaded;
  const { ctx } = loaded;
  if (!canViewPhoto(ctx, await scopeFor(ctx), id)) return NOT_FOUND();
  const size = request.nextUrl.searchParams.get("size") === "full" ? "full" : "thumb";
  const bytes = await readProfilePhoto(createAdminSupabase(), ctx.tenantId, id, size);
  if (!bytes) return NOT_FOUND();
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/webp",
      // The URL carries ?v= (the photo's version), so a new photo is a new URL.
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const loaded = await load(id);
  if (loaded instanceof NextResponse) return loaded;
  const { ctx, name } = loaded;
  if (!canManagePhoto(ctx, await scopeFor(ctx), id)) return NOT_FOUND();
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_PHOTO_BYTES + 64 * 1024) return NextResponse.json({ error: "That photo is over 1 MB." }, { status: 413 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob)) return NextResponse.json({ error: "Choose a photo." }, { status: 400 });
  if (file.size > MAX_PHOTO_BYTES) return NextResponse.json({ error: "That photo is over 1 MB." }, { status: 413 });
  try {
    const out = await storeProfilePhoto(createAdminSupabase(), ctx.tenantId, id, new Uint8Array(await file.arrayBuffer()), ctx.userId);
    await logChange(ctx.supabase, {
      tenantId: ctx.tenantId, objectType: "employees", objectId: id, objectLabel: name, action: "update", actorId: ctx.userId,
      changes: [{ field: "profile_photo", from: null, to: "changed" }],
    });
    return NextResponse.json(out);
  } catch (e: unknown) {
    if (e instanceof PhotoError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("profile photo upload failed:", (e as Error).message);
    return NextResponse.json({ error: "Could not save the photo." }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const loaded = await load(id);
  if (loaded instanceof NextResponse) return loaded;
  const { ctx, name } = loaded;
  if (!canManagePhoto(ctx, await scopeFor(ctx), id)) return NOT_FOUND();
  const removed = await removeProfilePhoto(createAdminSupabase(), ctx.tenantId, id);
  if (removed) {
    await logChange(ctx.supabase, {
      tenantId: ctx.tenantId, objectType: "employees", objectId: id, objectLabel: name, action: "update", actorId: ctx.userId,
      changes: [{ field: "profile_photo", from: "set", to: null }],
    });
  }
  return NextResponse.json({ removed });
}
