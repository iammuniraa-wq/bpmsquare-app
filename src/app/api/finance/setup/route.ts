import { NextResponse, type NextRequest } from "next/server";
import { ensureDefaultBankAccounts } from "@/lib/finance/bankAccounts";
import { logChange } from "@/lib/changeLog";
import { resolveCurrency } from "@/lib/currency";
import { bad, dbFailure, financeGuard, needsUpdate, readJson } from "@/lib/finance/server";
import { cleanSetup, erpConnected, setupPayload } from "@/lib/finance/setupServer";
import { templateFor } from "@/lib/finance/templates/gcc";
import { COUNTRIES } from "@/lib/finance/vat/schemes";

// GET what set-up will do; POST runs it once (admin). With a finance ERP connected the ERP keeps the books unless the
// admin confirms keeping them here as well (design section 13).
export async function GET() {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, books, pending } = ctx;
  const { data: t } = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  const currency = resolveCurrency((t as { config?: { currency?: string } } | null)?.config).code;
  const erp = await erpConnected(admin, tenantId);
  const country = COUNTRIES.find((c) => c.currency === currency)?.id ?? "other";
  return NextResponse.json({ books, needsDatabaseUpdate: pending, currency, erp, defaultCountry: country, template: templateFor(country, false) });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email, books, pending } = ctx;
  if (pending) return needsUpdate();
  if (books) return bad("The books are already set up", 409);
  const parsed = cleanSetup(await readJson(req));
  if (!parsed.ok) return bad(parsed.error, 422);
  const { data: t } = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  const currency = resolveCurrency((t as { config?: { currency?: string } } | null)?.config).code;
  const erp = await erpConnected(admin, tenantId);
  const owner = erp && !parsed.value.keep_books_here ? "erp" : "bpmsquare";
  const { error } = await admin.rpc("fin_setup", { p_tenant: tenantId, ...setupPayload(parsed.value, currency, owner), p_user: userId });
  if (error) return dbFailure(error);
  // Main bank and Cash (0321). Before that migration the table is not there and nothing happens.
  if (owner === "bpmsquare") await ensureDefaultBankAccounts(admin, tenantId, currency);
  await logChange(admin, {
    tenantId, objectType: "finance_settings", objectId: tenantId, objectLabel: "Books", action: "create", actorId: userId, actorEmail: email,
    changes: [{ field: "owner", from: null, to: owner }, { field: "go_live_date", from: null, to: parsed.value.go_live_date }, ...(erp && owner === "bpmsquare" ? [{ field: "two_books_confirmed", from: null, to: erp }] : [])],
  });
  return NextResponse.json({ ok: true, owner });
}
