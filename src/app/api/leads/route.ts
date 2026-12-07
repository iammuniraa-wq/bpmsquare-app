import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, getAuthUser } from "@/lib/supabase-server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { encrypt } from "@/lib/encryption";

const SOURCES = ["oem_referral", "amc", "direct"] as const;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
function cleanEnquiry(v: unknown): Record<string, string> | null {
  if (!v || typeof v !== "object") return null;
  const e = v as Record<string, unknown>;
  const out = {
    summary: str(e.summary, 1200), company: str(e.company, 200), contact_name: str(e.contact_name, 200),
    contact_email: str(e.contact_email, 320), email: str(e.email, 20000),
  };
  if (!out.summary && !out.email) return null;
  return { ...out, contact_email: out.contact_email ? encrypt(out.contact_email) ?? "" : "", email: out.email ? encrypt(out.email) ?? "" : "" };
}

export async function POST(request: NextRequest) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  const body = await request.json();
  const { account_id, title, source } = body;

  if (!account_id) return NextResponse.json({ error: "account_id is required" }, { status: 400 });
  if (!title?.trim()) return NextResponse.json({ error: "title is required" }, { status: 400 });

  // account_id comes from the request body -- verify it resolves to a row
  // this tenant actually owns before using it (per MULTI_TENANT_GUARDRAILS.md).
  const { data: account } = await supabase.from("accounts").select("id").eq("id", account_id).eq("tenant_id", tenantId).maybeSingle();
  if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });

  const row: Record<string, unknown> = {
    tenant_id: tenantId,
    account_id,
    title: title.trim(),
    source: SOURCES.includes(source) ? source : "direct",
    status: "new",
  };
  // The customer email the lead was read from (New lead → Read with AI) is kept on the lead so its page can show what was asked.
  // The email text and the sender's address are personal data, so both are encrypted at rest; the AI summary is not.
  const enquiry = cleanEnquiry(body.enquiry);
  let { data, error } = await supabase.from("leads").insert(enquiry ? { ...row, custom_data: { enquiry } } : row).select("id").single();
  if (error && enquiry && (error.code === "42703" || error.code === "PGRST204")) {
    ({ data, error } = await supabase.from("leads").insert(row).select("id").single());
  }

  if (error || !data) return NextResponse.json({ error: error?.message ?? "Insert failed" }, { status: 500 });
  const user = await getAuthUser();
  await logChange(supabase, {
    tenantId, objectType: "leads", objectId: data.id, objectLabel: title.trim(),
    action: "create", actorId: user?.id, actorEmail: user?.email,
    changes: diffForLog("leads", {}, { account_id, title: title.trim() }),
  });
  return NextResponse.json(data, { status: 201 });
}
