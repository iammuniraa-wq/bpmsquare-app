import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { listMembersForPicker } from "@/lib/sales/opportunityServer";
import { bad, dbFailure, financeGuard, isDate, isUuid, needsUpdate, readJson } from "@/lib/finance/server";
import { readFinanceSettings } from "@/lib/finance/settings";
import { VAT_SCHEME_IDS } from "@/lib/finance/vat/schemes";

export async function GET() {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, books, pending } = ctx;
  const members = await listMembersForPicker(admin, tenantId);
  return NextResponse.json({ books, members, needsDatabaseUpdate: pending });
}

// PUT { settings?, go_live_date?, fy_start_month?, vat_scheme?, status?, owner? }. Currency is never changed here.
export async function PUT(req: NextRequest) {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email, books, pending } = ctx;
  if (pending) return needsUpdate();
  if (!books) return bad("The books are not set up yet", 409);
  const body = await readJson(req);
  const patch: Record<string, unknown> = {};
  if (body.settings && typeof body.settings === "object") {
    const next = readFinanceSettings({ ...books.settings, ...(body.settings as Record<string, unknown>) });
    if (next.controller_user_ids.length) {
      const { data } = await admin.from("tenant_users").select("user_id").eq("tenant_id", tenantId).in("user_id", next.controller_user_ids.filter(isUuid));
      const known = new Set((data ?? []).map((r) => (r as { user_id: string }).user_id));
      next.controller_user_ids = next.controller_user_ids.filter((id) => known.has(id));
    }
    patch.settings = next;
  }
  const { count } = await admin.from("fin_entries").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  const used = (count ?? 0) > 0;
  if (body.go_live_date !== undefined) {
    if (!isDate(body.go_live_date)) return bad("Choose a date", 422);
    if (used) return bad("The go-live date cannot change once something is posted", 409);
    patch.go_live_date = body.go_live_date;
  }
  if (body.vat_scheme !== undefined) {
    if (!VAT_SCHEME_IDS.includes(body.vat_scheme as never)) return bad("Unknown VAT scheme", 422);
    patch.vat_scheme = body.vat_scheme;
  }
  if (body.status !== undefined) {
    if (body.status !== "active" && body.status !== "paused") return bad("Unknown status", 422);
    patch.status = body.status;
  }
  if (body.owner !== undefined && body.owner !== books.owner) {
    if (body.owner === "erp") {
      const { count: open } = await admin.from("fin_periods").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).neq("status", "locked");
      if ((open ?? 0) > 0) return bad("Hand the books to the ERP once every period is locked", 409);
    } else if (body.owner === "bpmsquare") {
      if (body.confirm_two_books !== true) return bad("Confirm that two systems will keep books for this workspace", 409);
    } else return bad("Unknown keeper", 422);
    patch.owner = body.owner;
  }
  if (Object.keys(patch).length === 0) return bad("Nothing to save");
  const { error } = await admin.from("fin_books").update({ ...patch, updated_at: new Date().toISOString(), updated_by: userId }).eq("tenant_id", tenantId);
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "finance_settings", objectId: tenantId, objectLabel: "Finance settings", action: "update", actorId: userId, actorEmail: email, changes: diffForLog("finance_settings", books as unknown as Record<string, unknown>, { ...books, ...patch }) });
  return NextResponse.json({ ok: true });
}
