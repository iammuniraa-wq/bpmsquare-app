import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { logChange } from "@/lib/changeLog";
import { validateRow, hasBlockingIssue } from "@/lib/import/validate";
import { nameKey, readImportBody, summarise } from "@/lib/import/server";
import { FIN_OPEN_ITEMS_IMPORT_SPEC } from "@/lib/import/financeSchema";
import type { RowOutcome } from "@/lib/import/types";
import { financeDw } from "@/lib/finance/dw";
import { decimalsOf, roundTo } from "@/lib/finance/money";
import { parseFnError } from "@/lib/finance/errors";

// Open customer and supplier items at go-live (design 14.4): one opening entry for the file, one open item per row,
// against Opening balance equity. All rows post together or none do. A document number already brought in for the same
// customer or supplier is refused, so a file can be loaded again after fixing the failed rows.
export async function POST(request: NextRequest) {
  const ctx = await financeDw("fin_open_items_import", true);
  if (ctx instanceof NextResponse) return ctx;
  // Also checked inside financeDw; stated here so every Data Workbench route shows its gate (objectFeatures.test.ts).
  const tenantId = ctx.tenantId;
  const gate = await assertObjectFeature(tenantId, "fin_open_items_import");
  if (gate) return gate;
  const { admin, userId, email, books } = ctx;
  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });
  const failAll = (reason: string) => NextResponse.json(summarise(rows.map((r) => ({ rowNum: r.rowNum, status: "failed" as const, reason }))));
  const decimals = decimalsOf(books!.base_currency);

  const [{ data: accts }, { data: sups }, { data: roles }, { data: existing }] = await Promise.all([
    admin.from("accounts").select("id, name, ref").eq("tenant_id", tenantId).limit(50000),
    admin.from("suppliers").select("id, name, ref").eq("tenant_id", tenantId).limit(50000),
    admin.from("fin_account_roles").select("role, account_id").eq("tenant_id", tenantId).in("role", ["ar", "ap", "opening_equity"]),
    admin.from("fin_open_items").select("party_id, doc_ref").eq("tenant_id", tenantId).eq("doc_type", "opening").neq("status", "void").limit(50000),
  ]);
  const role = new Map(((roles ?? []) as { role: string; account_id: string }[]).map((r) => [r.role, r.account_id]));
  if (!role.get("ar") || !role.get("ap") || !role.get("opening_equity")) return failAll("Set the receivables, payables and opening balance equity accounts in Settings > Finance first");
  const index = (list: { id: string; name: string; ref: string | null }[]) => {
    const m = new Map<string, string>();
    for (const r of list) { m.set(nameKey(r.name), r.id); if (r.ref) m.set(nameKey(r.ref), r.id); }
    return m;
  };
  const customers = index((accts ?? []) as { id: string; name: string; ref: string | null }[]);
  const suppliers = index((sups ?? []) as { id: string; name: string; ref: string | null }[]);
  const seen = new Set(((existing ?? []) as { party_id: string; doc_ref: string }[]).map((e) => `${e.party_id}|${nameKey(e.doc_ref)}`));

  const day = new Date(`${books!.go_live_date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  const entryDate = day.toISOString().slice(0, 10);
  const outcomes: RowOutcome[] = [];
  const lines: Record<string, unknown>[] = [];
  const items: Record<string, unknown>[] = [];
  let equity = 0;
  for (const { rowNum, values } of rows) {
    const validated = validateRow(FIN_OPEN_ITEMS_IMPORT_SPEC, values, rowNum);
    if (hasBlockingIssue(validated)) {
      outcomes.push({ rowNum, status: "failed", reason: validated.issues.filter((i) => i.severity === "error").map((i) => i.message).join("; ") });
      continue;
    }
    const v = validated.values;
    const supplier = v.party_type === "supplier";
    const partyId = (supplier ? suppliers : customers).get(nameKey(String(v.party)));
    if (!partyId) { outcomes.push({ rowNum, status: "failed", reason: `${supplier ? "Supplier" : "Customer"} "${v.party}" not found` }); continue; }
    const amount = roundTo(Number(v.amount) || 0, decimals);
    if (amount === 0) { outcomes.push({ rowNum, status: "failed", reason: "The amount is zero" }); continue; }
    const docDate = String(v.doc_date);
    if (docDate >= books!.go_live_date) { outcomes.push({ rowNum, status: "failed", reason: "The document is dated on or after go-live: post it as a document instead" }); continue; }
    const key = `${partyId}|${nameKey(String(v.doc_ref))}`;
    if (seen.has(key)) { outcomes.push({ rowNum, status: "skipped", reason: `${v.doc_ref} was brought in already` }); continue; }
    seen.add(key);
    // A customer owes: Dr receivables. A supplier is owed: Cr payables. The open item carries the sign of the control account.
    const signed = supplier ? -amount : amount;
    const party = { party_type: supplier ? "supplier" : "account", party_id: partyId };
    lines.push({
      line_no: lines.length + 1, account_id: role.get(supplier ? "ap" : "ar"), debit: signed > 0 ? signed : 0, credit: signed < 0 ? -signed : 0,
      amount_cur: signed, description: String(v.doc_ref).slice(0, 200), ...party,
    });
    items.push({
      control: supplier ? "ap" : "ar", ...party, doc_type: "opening", doc_ref: String(v.doc_ref).slice(0, 60), doc_date: docDate,
      due_date: v.due_date ? String(v.due_date) : docDate, currency: books!.base_currency, amount: signed, amount_base: signed,
    });
    equity = roundTo(equity + signed, decimals);
    outcomes.push({ rowNum, status: "inserted" });
  }
  if (outcomes.some((o) => o.status === "failed")) {
    return NextResponse.json(summarise(outcomes.map((o) => (o.status === "inserted" ? { ...o, status: "skipped" as const, reason: "Nothing posted: fix the failed rows" } : o))));
  }
  if (lines.length === 0) return NextResponse.json(summarise(outcomes));
  if (equity !== 0) lines.push({ line_no: lines.length + 1, account_id: role.get("opening_equity"), debit: equity < 0 ? -equity : 0, credit: equity > 0 ? equity : 0, amount_cur: -equity, description: "Open items brought in" });

  const { data, error } = await admin.rpc("fin_post", {
    p_tenant: tenantId,
    p_header: { entry_date: entryDate, source_type: "opening", event: "opening.open_items", description: "Open customer and supplier items", via: "import", posted_by: userId, controller: true },
    p_lines: lines, p_items: items, p_tax: [],
  });
  if (error) return failAll(parseFnError(error)?.message ?? error.message);
  await logChange(admin, { tenantId, objectType: "fin_entries", objectId: String(data), objectLabel: "Open items brought in", action: "create", actorId: userId, actorEmail: email });
  return NextResponse.json(summarise(outcomes));
}
