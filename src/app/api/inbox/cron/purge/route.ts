import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { cronSecretOk } from "@/lib/cronSecret";
import { purgeExpired } from "@/lib/inbox/purge";

// GET /api/inbox/cron/purge -- daily (vercel.json). Retention, owner decisions 2026-10-24: a message past its expiry
// (received + 90 days, or converted + 30 days) loses its body and its files and keeps a stub row (id, sender, subject,
// the record it became). Files copied onto a record at conversion are different objects and are never touched.

export const maxDuration = 120;

export async function GET(request: NextRequest) {
  if (!cronSecretOk(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    // One pass over the workspaces, each with its own turn; a bigger backlog drains on the following days.
    const r = await purgeExpired(createAdminSupabase());
    return NextResponse.json({ ok: true, emails: r.emails, files: r.files, ...(r.pending ? { pending_migration: true } : {}) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
