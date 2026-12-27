import { NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { requireWfm } from "@/lib/wfm/server";
import { readProfilePhoto } from "@/lib/wfm/profilePhoto";

// The signed-in person's own profile photo thumbnail, for the avatar in the top bar (owner decision 2026-12-27).
// Only ever the caller's own linked employee; 404 when there is none, the table is missing, or WFM is off, and the
// bar then keeps its initials.
export const maxDuration = 15;

export async function GET() {
  let ctx;
  try {
    ctx = await requireWfm();
  } catch {
    return new NextResponse(null, { status: 404 });
  }
  if (!ctx.employee) return new NextResponse(null, { status: 404 });
  const bytes = await readProfilePhoto(createAdminSupabase(), ctx.tenantId, ctx.employee.id, "thumb");
  if (!bytes) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, max-age=300" } });
  return new NextResponse(new Uint8Array(bytes), {
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" },
  });
}
