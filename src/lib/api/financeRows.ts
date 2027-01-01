import "server-only";
import { createAdminSupabase } from "@/lib/supabase-server";
import type { QueryableField } from "./query";

// Finance for the v1 API, Talk to data and Reports (docs/design/finance.md 14.5). Read only. Every key that reaches these
// is scoped to the object by name (EXPLICIT_SCOPE_ONLY); in the app every source is gated on a finance workcenter.
// Deliberately never selected: payment notes and journal line descriptions typed by people are kept to the entry
// description; custom_data is left out of lines; posted_by (a user id) is left out everywhere.

const f = (path: string, type: QueryableField["type"], searchable = false): QueryableField => ({ path, type, ...(searchable ? { searchable } : {}) });

export const LEDGER_ACCOUNT_FIELDS = [
  f("id", "string"), f("code", "string", true), f("name", "string", true), f("type", "string"), f("subtype", "string"), f("control", "string"),
  f("active", "boolean"), f("balance", "number"),
];
export const JOURNAL_ENTRY_FIELDS = [
  f("id", "string"), f("ref", "string", true), f("entry_date", "date"), f("source_type", "string"), f("source_ref", "string", true), f("event", "string"),
  f("description", "string", true), f("total", "number"), f("currency", "string"), f("reversed", "boolean"), f("is_reversal", "boolean"), f("via", "string"),
];
export const LEDGER_LINE_FIELDS = [
  f("entry_date", "date"), f("entry_ref", "string", true), f("source_type", "string"), f("source_ref", "string", true),
  f("account.code", "string", true), f("account.name", "string", true), f("account.type", "string"), f("debit", "number"), f("credit", "number"),
  f("amount", "number"), f("cost_centre.code", "string", true), f("project.name", "string", true), f("party.name", "string", true),
];
export const OPEN_ITEM_FIELDS = [
  f("id", "string"), f("control", "string"), f("party_type", "string"), f("party.name", "string", true), f("doc_type", "string"), f("doc_ref", "string", true),
  f("doc_date", "date"), f("due_date", "date"), f("currency", "string"), f("amount", "number"), f("open_amount", "number"), f("status", "string"),
  f("days_overdue", "number"),
];
export const PAYMENT_FIELDS = [
  f("id", "string"), f("ref", "string", true), f("direction", "string"), f("payment_date", "date"), f("party_type", "string"), f("party.name", "string", true),
  f("currency", "string"), f("amount", "number"), f("charges", "number"), f("method", "string"), f("reference", "string", true), f("status", "string"),
  f("bank_account.name", "string", true), f("created_at", "date"),
];
export const SUPPLIER_BILL_FIELDS = [
  f("id", "string"), f("ref", "string", true), f("kind", "string"), f("supplier.name", "string", true), f("supplier_ref", "string", true),
  f("bill_date", "date"), f("due_date", "date"), f("currency", "string"), f("net", "number"), f("vat", "number"), f("total", "number"),
  f("status", "string"), f("match_status", "string"), f("purchase_order.ref", "string", true), f("created_at", "date"),
];

// PostgREST returns at most 1000 rows a request. A missing table means the migrations are pending: nothing to show yet.
async function all(tenantId: string, table: string, columns: string, order: string, max = 10000): Promise<Record<string, unknown>[]> {
  const admin = createAdminSupabase();
  const out: Record<string, unknown>[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await admin.from(table).select(columns).eq("tenant_id", tenantId).order(order, { ascending: false }).range(from, from + 999);
    if (error) return out;
    out.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

const num = (v: unknown) => Number(v ?? 0);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) ?? null;
const today = () => new Date().toISOString().slice(0, 10);

/** Names of customers and suppliers, for the party columns. */
async function partyNames(tenantId: string, rows: { party_type?: unknown; party_id?: unknown }[]) {
  const admin = createAdminSupabase();
  const ids = (kind: string) => [...new Set(rows.filter((r) => r.party_type === kind && r.party_id).map((r) => String(r.party_id)))];
  const acc = ids("account");
  const sup = ids("supplier");
  const [a, s] = await Promise.all([
    acc.length ? admin.from("accounts").select("id, name").eq("tenant_id", tenantId).in("id", acc.slice(0, 1000)) : Promise.resolve({ data: [] }),
    sup.length ? admin.from("suppliers").select("id, name").eq("tenant_id", tenantId).in("id", sup.slice(0, 1000)) : Promise.resolve({ data: [] }),
  ]);
  const m = new Map<string, { id: string; name: string }>();
  for (const r of [...((a.data ?? []) as { id: string; name: string }[]), ...((s.data ?? []) as { id: string; name: string }[])]) m.set(r.id, { id: r.id, name: r.name });
  return (r: { party_id?: unknown }) => (r.party_id ? m.get(String(r.party_id)) ?? null : null);
}

export async function loadLedgerAccountsForApi(tenantId: string): Promise<Record<string, unknown>[]> {
  const rows = await all(tenantId, "fin_accounts", "id, code, name, name_ar, type, subtype, control, parent_id, is_heading, active", "code");
  if (!rows.length) return rows;
  const d = today();
  const { data } = await createAdminSupabase().rpc("fin_trial_balance", { p_tenant: tenantId, p_from: d, p_to: d, p_cost_centre: null, p_project: null, p_entity: null });
  const bal = new Map(((data ?? []) as { account_id: string; closing: number }[]).map((r) => [r.account_id, num(r.closing)]));
  return rows.map((r) => ({ ...r, balance: bal.get(String(r.id)) ?? 0, _links: { self: `/api/v1/ledger-accounts?q=${encodeURIComponent(String(r.code))}` } }));
}

export const loadJournalEntriesForApi = async (tenantId: string) =>
  (await all(tenantId, "fin_entries", "id, ref, entry_date, source_type, source_id, source_ref, event, description, total, currency, date_shifted, reverses_id, reversed_by_id, posted_at, via", "posted_at"))
    .map((r) => ({ ...r, reversed: !!r.reversed_by_id, is_reversal: !!r.reverses_id, _links: { self: `/api/v1/journal-entries/${r.id}` } }));

/** One entry with its lines, or null when it is not this workspace's. */
export async function loadJournalEntryForApi(tenantId: string, id: string) {
  const admin = createAdminSupabase();
  const { data: e } = await admin.from("fin_entries")
    .select("id, ref, entry_date, source_type, source_id, source_ref, event, description, total, currency, date_shifted, reverses_id, reversed_by_id, posted_at, via")
    .eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!e) return null;
  const { data: lines } = await admin.from("fin_entry_lines")
    .select("line_no, debit, credit, amount_cur, party_type, party_id, fin_accounts(code, name), fin_cost_centres(code, name), contract_projects(name)")
    .eq("tenant_id", tenantId).eq("entry_id", id).order("line_no");
  const raw = (lines ?? []) as Record<string, unknown>[];
  const party = await partyNames(tenantId, raw);
  return {
    ...e,
    lines: raw.map(({ fin_accounts, fin_cost_centres, contract_projects, ...l }) => ({ ...l, account: one(fin_accounts), cost_centre: one(fin_cost_centres), project: one(contract_projects), party: party(l) })),
    _links: { self: `/api/v1/journal-entries/${id}` },
  };
}

/** The posted lines, newest first (at most 10,000): one row per line with its entry, account, dimensions and party. */
export async function loadLedgerLinesForApi(tenantId: string): Promise<Record<string, unknown>[]> {
  const rows = await all(tenantId, "fin_entry_lines",
    "entry_id, line_no, entry_date, debit, credit, party_type, party_id, fin_accounts(code, name, type), fin_cost_centres(code, name), contract_projects(name), fin_entries(ref, source_type, source_ref)",
    "entry_date");
  const party = await partyNames(tenantId, rows);
  return rows.map(({ fin_accounts, fin_cost_centres, contract_projects, fin_entries, ...r }) => {
    const e = one(fin_entries) as { ref?: string; source_type?: string; source_ref?: string | null } | null;
    return {
      ...r, entry_ref: e?.ref ?? null, source_type: e?.source_type ?? null, source_ref: e?.source_ref ?? null,
      account: one(fin_accounts), cost_centre: one(fin_cost_centres), project: one(contract_projects), party: party(r),
      amount: num(r.debit) - num(r.credit),
    };
  });
}

export async function loadOpenItemsForApi(tenantId: string): Promise<Record<string, unknown>[]> {
  const rows = (await all(tenantId, "fin_open_items", "id, control, party_type, party_id, doc_type, doc_id, doc_ref, doc_date, due_date, currency, amount, amount_base, open_amount, status, project_id", "due_date"))
    .filter((r) => r.status === "open");
  const party = await partyNames(tenantId, rows);
  const now = Date.parse(today());
  return rows.map((r) => {
    const due = Date.parse(String(r.due_date));
    return { ...r, party: party(r), days_overdue: Number.isFinite(due) && due < now ? Math.round((now - due) / 86400000) : 0 };
  });
}

export async function loadPaymentsForApi(tenantId: string): Promise<Record<string, unknown>[]> {
  const rows = await all(tenantId, "fin_payments",
    "id, ref, direction, party_type, party_id, payment_date, bank_account_id, currency, fx_rate, amount, charges, method, reference, status, source_type, source_id, entry_id, open_item_id, custom_data, created_at, fin_bank_accounts(name, kind)",
    "created_at");
  const party = await partyNames(tenantId, rows);
  return rows.map(({ fin_bank_accounts, ...r }) => ({ ...r, party: party(r), bank_account: one(fin_bank_accounts), _links: { self: `/api/v1/payments/${r.id}` } }));
}

/** One receipt or payment with its allocations, or null when it is not this workspace's. */
export async function loadPaymentForApi(tenantId: string, id: string) {
  const header = (await loadPaymentsForApi(tenantId)).find((r) => r.id === id);
  if (!header) return null;
  const admin = createAdminSupabase();
  const itemId = (header.open_item_id as string | null | undefined) ?? null;
  if (!itemId) return { ...header, allocations: [] };
  const { data: allocs } = await admin.from("fin_allocations")
    .select("id, debit_item_id, credit_item_id, amount, alloc_date, status")
    .eq("tenant_id", tenantId).or(`debit_item_id.eq.${itemId},credit_item_id.eq.${itemId}`).eq("status", "active");
  const other = ((allocs ?? []) as { debit_item_id: string; credit_item_id: string }[]).map((a) => (a.debit_item_id === itemId ? a.credit_item_id : a.debit_item_id));
  const { data: items } = other.length
    ? await admin.from("fin_open_items").select("id, doc_type, doc_id, doc_ref, doc_date, due_date").eq("tenant_id", tenantId).in("id", other)
    : { data: [] };
  const byId = new Map(((items ?? []) as { id: string }[]).map((i) => [i.id, i]));
  return {
    ...header,
    allocations: ((allocs ?? []) as { id: string; debit_item_id: string; credit_item_id: string; amount: number; alloc_date: string }[]).map((a) => ({
      id: a.id, amount: num(a.amount), date: a.alloc_date, document: byId.get(a.debit_item_id === itemId ? a.credit_item_id : a.debit_item_id) ?? null,
    })),
  };
}


/** Supplier bills and credits. The note and who made or posted it are internal and left out. */
export async function loadSupplierBillsForApi(tenantId: string): Promise<Record<string, unknown>[]> {
  const rows = await all(tenantId, "supplier_bills",
    "id, ref, kind, supplier_id, supplier_ref, bill_date, due_date, purchase_order_id, original_bill_id, currency, vat_treatment, net, vat, total, status, match_status, entry_id, custom_data, created_at, suppliers(name), purchase_orders(ref)",
    "created_at");
  return rows.map(({ suppliers, purchase_orders, ...r }) => ({ ...r, supplier: one(suppliers), purchase_order: one(purchase_orders), _links: { self: `/api/v1/supplier-bills/${r.id}` } }));
}

/** One bill with its lines, or null when it is not this workspace's. */
export async function loadSupplierBillForApi(tenantId: string, id: string) {
  const admin = createAdminSupabase();
  const { data: b } = await admin.from("supplier_bills")
    .select("id, ref, kind, supplier_id, supplier_ref, bill_date, due_date, purchase_order_id, original_bill_id, currency, vat_treatment, net, vat, total, status, match_status, entry_id, custom_data, created_at, suppliers(name), purchase_orders(ref)")
    .eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!b) return null;
  const { suppliers, purchase_orders, ...header } = b as Record<string, unknown>;
  const { data: lines } = await admin.from("supplier_bill_lines")
    .select("id, line_no, purchase_order_line_id, description, qty, uom, rate, amount, vat_category, vat_rate, match, fin_accounts(code, name), fin_cost_centres(code), contract_projects(name)")
    .eq("tenant_id", tenantId).eq("bill_id", id).order("line_no");
  return {
    ...header, supplier: one(suppliers), purchase_order: one(purchase_orders),
    lines: ((lines ?? []) as Record<string, unknown>[]).map(({ fin_accounts, fin_cost_centres, contract_projects, ...l }) => ({
      ...l, qty: num(l.qty), rate: num(l.rate), amount: num(l.amount), account: one(fin_accounts), cost_centre: one(fin_cost_centres), project: one(contract_projects),
    })),
  };
}
