import { OnlineError } from "../contract";
import type { Metric, ObjectId, OnlineClient, OnlinePack, SourceCompany, SourceRow } from "../contract";
import { all, dec, encodeState, lit, page, parseState, pick, round2, scalar } from "../online/odata";

// Business Central online as the OLD system, read over API v2.0 (/api/v2.0/companies(<id>)/...). The company code here is the company name; its id is
// looked up once per client. Column names are the field names of the API. Every resource and field below was checked on Microsoft Learn
// (api-reference/v2.0/resources, 2026-12-16) unless a comment says UNVERIFIED.

type Rec = Record<string, unknown>;
type Lookups = { terms: Map<string, string>; locations: Map<string, string>; dims: Map<string, string>; currency: string | null };
type Ctx = { company: string; cutover: string | null; cursor: string | null };
type Env = { client: OnlineClient; id: string; lk: Lookups };
type Spec = {
  /** Collection under the company; empty = this old system has no such data. */
  set: string;
  columns: Record<string, string | null>;
  raw: string[];
  filter?: string;
  expand?: string;
  /** Turns one API record into rows (orders with lines give many). */
  rows?: (rec: Rec, env: Env, ctx: Ctx) => SourceRow[] | Promise<SourceRow[]>;
};

/** "Code=Value;Code=Value" from an expanded dimensionSetLines list (fields code and valueCode). */
const dimText = (rec: Rec): string | null => {
  const list = Array.isArray(rec.dimensionSetLines) ? (rec.dimensionSetLines as Rec[]) : [];
  const parts = list.filter((d) => d.code && d.valueCode).map((d) => `${d.code}=${d.valueCode}`);
  return parts.length ? parts.join(";") : null;
};

const PARTY_RAW = ["number", "displayName", "addressLine1", "addressLine2", "city", "country", "postalCode", "phoneNumber", "email", "taxRegistrationNumber", "currencyCode", "paymentTermsId", "blocked"];
const partyRows = (rec: Rec, { lk }: Env): SourceRow[] => {
  const row = pick(rec, [...PARTY_RAW, "creditLimit", "taxAreaDisplayName"]);
  row.address = [rec.addressLine1, rec.addressLine2].filter((x) => typeof x === "string" && x).join(", ") || null;
  row.paymentTerms = lk.terms.get(String(rec.paymentTermsId ?? "")) ?? null;
  // An empty currency code means the company currency.
  row.currencyCode = (rec.currencyCode as string) || lk.currency;
  // customer: " ", Ship, Invoice, All. vendor: " ", Payment, All.
  row.isBlocked = typeof rec.blocked === "string" && rec.blocked.trim() !== "";
  return [row];
};
const partyColumns = (who: "customer" | "vendor"): Record<string, string | null> => ({
  number: "number", name: "displayName",
  // The API has no customer or vendor posting group; the user picks one value for all in the Fields tab.
  group: null, currency: "currencyCode", payment_terms: "paymentTerms", tax_group: who === "customer" ? "taxAreaDisplayName" : null, tax_number: "taxRegistrationNumber", address: "address", city: "city",
  postcode: "postalCode", country: "country", phone: "phoneNumber", email: "email", ...(who === "customer" ? { credit_limit: "creditLimit" } : {}), blocked: "isBlocked", dimensions: null,
});

const sales = (who: "customer" | "vendor") => (who === "customer"
  ? { head: "salesOrders", lines: "salesOrderLines", party: "customerNumber", delivery: "requestedDeliveryDate", ref: "externalDocumentNumber", sent: "shippedQuantity", price: "unitPrice" }
  : { head: "purchaseOrders", lines: "purchaseOrderLines", party: "vendorNumber", delivery: "requestedReceiptDate", ref: null, sent: "receivedQuantity", price: "directUnitCost" });

const orderHead = (who: "customer" | "vendor"): Spec => {
  const k = sales(who);
  return {
    set: k.head, filter: "status eq 'Open'", expand: "dimensionSetLines",
    raw: ["number", k.party, "orderDate", k.delivery, ...(k.ref ? [k.ref] : []), "currencyCode", "paymentTermsId"],
    columns: { number: "number", party: k.party, order_date: "orderDate", delivery_date: k.delivery, reference: k.ref, currency: "currencyCode", payment_terms: "paymentTerms", warehouse: null, dimensions: "dimensions" },
    rows: (rec, { lk }) => {
      const row = pick(rec, ["number", k.party, "orderDate", k.delivery, ...(k.ref ? [k.ref] : [])]);
      row.currencyCode = (rec.currencyCode as string) || lk.currency;
      row.paymentTerms = lk.terms.get(String(rec.paymentTermsId ?? "")) ?? null;
      row.dimensions = dimText(rec);
      return [row];
    },
  };
};
const orderLines = (who: "customer" | "vendor"): Spec => {
  const k = sales(who);
  return {
    set: k.head, filter: "status eq 'Open'", expand: k.lines, raw: ["number"],
    columns: { order: "orderNumber", line: "sequence", item: "itemNumber", description: "description", quantity: "openQuantity", unit: "unitOfMeasureCode", price: k.price, discount_pct: "discountPercent", warehouse: "location", tax_group: "taxCode", dimensions: null },
    rows: (rec, { lk }) => {
      const list = Array.isArray(rec[k.lines]) ? (rec[k.lines] as Rec[]) : [];
      return list.filter((l) => String(l.lineType ?? "Item") === "Item").map((l) => {
        const row = pick(l, ["sequence", "description", "unitOfMeasureCode", k.price, "discountPercent", "taxCode"]);
        row.orderNumber = scalar(rec.number);
        row.itemNumber = scalar(l.lineObjectNumber);
        row.location = lk.locations.get(String(l.locationId ?? "")) ?? null;
        // What is still to be delivered: ordered minus shipped or received.
        row.openQuantity = Math.max(0, dec(l.quantity) - dec(l[k.sent]));
        return row;
      }).filter((r) => (r.openQuantity as number) > 0);
    },
  };
};

// ---- open documents --------------------------------------------------------------------------------------------------------------------

type Part = { set: string; raw: string[]; party: string; date: string; sign: 1 | -1; docType: "Invoice" | "Credit Memo"; side: "debitAmount" | "creditAmount"; remaining: string | null };
const PARTS: Record<"customer" | "vendor", Record<string, Part>> = {
  customer: {
    inv: { set: "salesInvoices", raw: ["number", "customerNumber", "invoiceDate", "dueDate", "currencyCode", "remainingAmount", "totalAmountIncludingTax"], party: "customerNumber", date: "invoiceDate", sign: 1, docType: "Invoice", side: "debitAmount", remaining: "remainingAmount" },
    memo: { set: "salesCreditMemos", raw: ["number", "customerNumber", "creditMemoDate", "dueDate", "currencyCode", "totalAmountIncludingTax"], party: "customerNumber", date: "creditMemoDate", sign: -1, docType: "Credit Memo", side: "creditAmount", remaining: null },
  },
  vendor: {
    // purchaseInvoice has no remainingAmount: a part-paid invoice is read at its full amount, which the control total will show.
    inv: { set: "purchaseInvoices", raw: ["number", "vendorNumber", "invoiceDate", "dueDate", "currencyCode", "totalAmountIncludingTax"], party: "vendorNumber", date: "invoiceDate", sign: 1, docType: "Invoice", side: "creditAmount", remaining: null },
    memo: { set: "purchaseCreditMemos", raw: ["number", "vendorNumber", "creditMemoDate", "dueDate", "currencyCode", "totalAmountIncludingTax"], party: "vendorNumber", date: "creditMemoDate", sign: -1, docType: "Credit Memo", side: "debitAmount", remaining: null },
  },
};
const openColumns: Record<string, string | null> = { number: "number", party: "party", date: "date", due_date: "dueDate", description: null, currency: "currencyCode", amount: "amount", amount_lcy: "amountLcy", dimensions: "dimensions" };

/** The amount in company currency of a foreign-currency document: the posted general ledger entries of its document number (the receivable or payable side), scaled by the open share. */
async function lcyAmount(env: Env, part: Part, doc: Rec, share: number): Promise<number | null> {
  const f = `documentNumber eq ${lit(String(doc.number))} and documentType eq '${part.docType}'`;
  const entries = await all(env.client, `${base(env.id)}/generalLedgerEntries?$filter=${encodeURIComponent(f)}&$select=debitAmount,creditAmount`);
  if (!entries.length) return null;
  return round2(entries.reduce((s, e) => s + dec(e[part.side]), 0) * share);
}

async function openRows(env: Env, part: Part, cursorLink: string | null): Promise<{ rows: SourceRow[]; next: string | null }> {
  const q = `$filter=${encodeURIComponent("status eq 'Open'")}&$select=${part.raw.join(",")}&$expand=dimensionSetLines`;
  const p = await page(env.client, `${base(env.id)}/${part.set}?${q}`, cursorLink);
  const rows: SourceRow[] = [];
  for (const d of p.value) {
    const total = dec(d.totalAmountIncludingTax);
    const open = part.remaining ? dec(d[part.remaining]) : total;
    if (open === 0) continue;
    const currency = (d.currencyCode as string) || env.lk.currency;
    const own = !d.currencyCode || d.currencyCode === env.lk.currency;
    const share = total !== 0 ? open / total : 1;
    const lcy = own ? open : await lcyAmount(env, part, d, share);
    rows.push({ number: scalar(d.number), party: scalar(d[part.party]), date: scalar(d[part.date]), dueDate: scalar(d.dueDate), currencyCode: currency,
      amount: part.sign * round2(open), amountLcy: lcy === null ? null : part.sign * round2(lcy), dimensions: dimText(d) });
  }
  return { rows, next: p.next };
}

const SPECS: Partial<Record<ObjectId, Spec>> = {
  main_accounts: {
    set: "accounts", raw: ["number", "displayName", "category", "accountType", "blocked"],
    columns: { number: "number", name: "displayName", type: "accountKind", blocked: "blocked" },
    rows: (rec) => {
      const row = pick(rec, ["number", "displayName", "category", "accountType", "blocked"]);
      const t = String(rec.accountType ?? "");
      const c = String(rec.category ?? "").toLowerCase();
      row.accountKind = t === "Heading" || t === "Begin-Total" ? "heading" : t === "Total" || t === "End-Total" ? "total"
        : c === "income" || c === "revenue" ? "revenue" : c === "expense" || c === "costofgoodssold" ? "expense" : "balance_sheet";
      return [row];
    },
  },
  payment_terms: {
    // dueDateCalculation is text such as "30D" or "1M"; days and months are taken from it.
    set: "paymentTerms", raw: ["code", "displayName", "dueDateCalculation"],
    columns: { code: "code", name: "displayName", days: "days", months: "months", end_of_month: null },
    rows: (rec) => {
      const row = pick(rec, ["code", "displayName", "dueDateCalculation"]);
      const calc = String(rec.dueDateCalculation ?? "");
      const d = /(\d+)\s*D/i.exec(calc), m = /(\d+)\s*M/i.exec(calc);
      row.days = d ? Number(d[1]) : null;
      row.months = m ? Number(m[1]) : null;
      return [row];
    },
  },
  // No such resource in API v2.0: the user chooses one new group for all.
  customer_groups: { set: "", raw: [], columns: { code: null, name: null } },
  vendor_groups: { set: "", raw: [], columns: { code: null, name: null } },
  item_groups: { set: "itemCategories", raw: ["code", "displayName"], columns: { code: "code", name: "displayName" } },
  units: { set: "unitsOfMeasure", raw: ["code", "displayName"], columns: { code: "code", name: "displayName" } },
  warehouses: { set: "locations", raw: ["code", "displayName"], columns: { code: "code", name: "displayName", site: null } },
  dimension_values: {
    set: "dimensionValues", raw: ["code", "displayName", "dimensionId"],
    columns: { dimension: "dimensionCode", value: "code", name: "displayName" },
    rows: (rec, { lk }) => {
      const row = pick(rec, ["code", "displayName", "dimensionId"]);
      row.dimensionCode = lk.dims.get(String(rec.dimensionId ?? "")) ?? null;
      return [row];
    },
  },
  customers: { set: "customers", raw: [...PARTY_RAW, "creditLimit", "taxAreaDisplayName"], columns: partyColumns("customer"), rows: partyRows },
  vendors: { set: "vendors", raw: PARTY_RAW, columns: partyColumns("vendor"), rows: partyRows },
  items: {
    set: "items", raw: ["number", "displayName", "itemCategoryCode", "type", "baseUnitOfMeasureCode", "unitPrice", "unitCost", "taxGroupCode", "gtin", "blocked"],
    columns: {
      number: "number", name: "displayName", group: "itemCategoryCode", type: "itemType", unit: "baseUnitOfMeasureCode", sales_price: "unitPrice", cost_price: "unitCost", tax_group: "taxGroupCode",
      net_weight: null, barcode: "gtin", blocked: "blocked",
    },
    rows: (rec) => {
      const row = pick(rec, ["number", "displayName", "itemCategoryCode", "baseUnitOfMeasureCode", "unitPrice", "unitCost", "taxGroupCode", "gtin", "blocked"]);
      row.itemType = String(rec.type) === "Service" ? "service" : "stock";
      return [row];
    },
  },
  bank_accounts: {
    set: "bankAccounts", raw: ["number", "displayName", "bankAccountNumber", "iban", "currencyCode"],
    columns: { code: "number", name: "displayName", bank_number: "bankAccountNumber", iban: "iban", swift: null, currency: "currencyCode", account: null },
  },
  sales_orders: orderHead("customer"),
  sales_order_lines: orderLines("customer"),
  purchase_orders: orderHead("vendor"),
  purchase_order_lines: orderLines("vendor"),
  ledger_balances: {
    // The trial balance resource at the cutover date, posting accounts only; it carries no dimensions. dateFilter is on Learn; that "le" gives the balance at that date is UNVERIFIED.
    set: "trialBalance", raw: ["number", "accountType", "balanceAtDateDebit", "balanceAtDateCredit"],
    columns: { account: "number", dimensions: null, debit: "debit", credit: "credit" },
    rows: (rec) => {
      if (String(rec.accountType) !== "Posting") return [];
      const net = round2(Math.abs(dec(rec.balanceAtDateDebit)) - Math.abs(dec(rec.balanceAtDateCredit)));
      return net === 0 ? [] : [{ number: scalar(rec.number), debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 }];
    },
  },
  stock_on_hand: {
    // One row per item (itemLedgerEntry has no location or remaining quantity): items.inventory valued at unitCost.
    set: "items", filter: "type eq 'Inventory'", raw: ["number", "inventory", "unitCost"],
    columns: { item: "number", warehouse: null, location: null, batch: null, quantity: "inventory", value: "stockValue" },
    rows: (rec) => {
      const q = dec(rec.inventory);
      return q === 0 ? [] : [{ number: scalar(rec.number), inventory: q, stockValue: round2(q * dec(rec.unitCost)) }];
    },
  },
};
const OPEN_COLUMNS: Partial<Record<ObjectId, Record<string, string | null>>> = { customer_invoices: openColumns, vendor_invoices: openColumns };
const HISTORY_COLUMNS = { period: "period", account: "accountNumber", dimensions: "dimensions", debit: "debit", credit: "credit" };
// bank_balances: the bank account resource has no balance and no link to its ledger account, so nothing is read.

const idCache = new WeakMap<OnlineClient, Map<string, string>>();
const lkCache = new WeakMap<OnlineClient, Map<string, Lookups>>();
const base = (id: string): string => `/api/v2.0/companies(${id})`;

async function companyId(client: OnlineClient, code: string): Promise<string> {
  let m = idCache.get(client);
  if (!m) idCache.set(client, (m = new Map()));
  const known = m.get(code);
  if (known) return known;
  for (const c of await all(client, "/api/v2.0/companies?$select=id,name")) m.set(String(c.name), String(c.id));
  const id = m.get(code);
  if (!id) throw new OnlineError(`The company ${code} does not exist in this environment.`, 404);
  return id;
}

async function currencyOf(client: OnlineClient, id: string): Promise<string | null> {
  try {
    const r = await all(client, `${base(id)}/companyInformation?$select=currencyCode`); // empty = local currency, which the API does not name
    return r.length && r[0].currencyCode ? String(r[0].currencyCode) : null;
  } catch { return null; }
}

async function env(client: OnlineClient, code: string): Promise<Env> {
  let m = lkCache.get(client);
  if (!m) lkCache.set(client, (m = new Map()));
  const id = await companyId(client, code);
  const known = m.get(code);
  if (known) return { client, id, lk: known };
  const map = async (set: string, key: string): Promise<Map<string, string>> => {
    try { return new Map((await all(client, `${base(id)}/${set}?$select=id,${key}`)).map((r) => [String(r.id), String(r[key])])); } catch { return new Map(); }
  };
  const lk: Lookups = { terms: await map("paymentTerms", "code"), locations: await map("locations", "code"), dims: await map("dimensions", "code"), currency: await currencyOf(client, id) };
  m.set(code, lk);
  return { client, id, lk };
}

const cutoverDate = (cutover: string | null): string => cutover ?? new Date().toISOString().slice(0, 10);
const month = (d: string): string => `${d.slice(0, 7)}-01`;

/** generalLedgerEntries summed per month, account and dimensions; the running sums travel in the cursor and the rows come out on the last page. */
async function historyStep(e: Env, ctx: Ctx): Promise<{ rows: SourceRow[]; next: string | null }> {
  const state = parseState(ctx.cursor) ?? { acc: {} };
  const acc = state.acc ?? {};
  const q = `$filter=${encodeURIComponent(`postingDate le ${cutoverDate(ctx.cutover)}`)}&$select=postingDate,accountNumber,debitAmount,creditAmount&$expand=dimensionSetLines`;
  const p = await page(e.client, `${base(e.id)}/generalLedgerEntries?${q}`, state.link ?? null);
  for (const g of p.value) {
    if (!g.accountNumber || !g.postingDate) continue;
    const key = [month(String(g.postingDate).slice(0, 10)), g.accountNumber, dimText(g) ?? ""].join("\u0001");
    const cur = (acc[key] ??= [0, 0]);
    cur[0] += dec(g.debitAmount);
    cur[1] += dec(g.creditAmount);
  }
  if (p.next) return { rows: [], next: encodeState({ link: p.next, acc }) };
  const rows: SourceRow[] = [];
  for (const [key, [d, c]] of Object.entries(acc)) {
    const [period, accountNumber, dimensions] = key.split("\u0001");
    const net = round2(d - c);
    if (net !== 0) rows.push({ period, accountNumber, dimensions: dimensions || null, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 });
  }
  return { rows, next: null };
}

export const bcSource: OnlinePack = {
  id: "bc",
  ownTotals: ["debit", "credit", "customers", "vendors"],
  columns: (object) => ({ ...(SPECS[object]?.columns ?? OPEN_COLUMNS[object] ?? (object === "ledger_history" ? HISTORY_COLUMNS : {})) }),

  async companies(client): Promise<SourceCompany[]> {
    const list = await all(client, "/api/v2.0/companies?$select=id,name,displayName");
    const out: SourceCompany[] = [];
    for (const c of list) out.push({ code: String(c.name), name: String(c.displayName || c.name), currency: await currencyOf(client, String(c.id)) });
    return out;
  },

  async read(client, object, ctx) {
    if (object === "bank_balances") return { rows: [], next: null };
    const e = await env(client, ctx.company);
    if (object === "ledger_history") return historyStep(e, ctx);
    if (object === "customer_invoices" || object === "vendor_invoices") {
      const who = object === "customer_invoices" ? "customer" : "vendor";
      const st = parseState(ctx.cursor);
      const key = st?.part === "memo" ? "memo" : "inv";
      const res = await openRows(e, PARTS[who][key], st?.link ?? (ctx.cursor && !st ? ctx.cursor : null));
      if (res.next) return { rows: res.rows, next: encodeState({ part: key, link: res.next }) };
      return { rows: res.rows, next: key === "inv" ? encodeState({ part: "memo" }) : null };
    }
    const spec = SPECS[object];
    if (!spec || !spec.set) return { rows: [], next: null };
    const filters = [spec.filter, object === "ledger_balances" ? `dateFilter le ${cutoverDate(ctx.cutover)}` : ""].filter(Boolean);
    const query: string[] = [];
    if (filters.length) query.push(`$filter=${encodeURIComponent(filters.join(" and "))}`);
    query.push(`$select=${spec.raw.join(",")}`);
    if (spec.expand) query.push(`$expand=${spec.expand}`);
    const p = await page(client, `${base(e.id)}/${spec.set}?${query.join("&")}`, ctx.cursor);
    const rows: SourceRow[] = [];
    for (const rec of p.value) rows.push(...(spec.rows ? await spec.rows(rec, e, ctx) : [pick(rec, spec.raw)]));
    return { rows, next: p.next };
  },

  async total(client, metric: Metric, ctx): Promise<number | null> {
    const e = await env(client, ctx.company);
    const sum = async (path: string, f: (r: Rec) => number): Promise<number> => round2((await all(client, path)).reduce((s, r) => s + f(r), 0));
    const tb = `${base(e.id)}/trialBalance?$filter=${encodeURIComponent(`dateFilter le ${cutoverDate(ctx.cutover)}`)}&$select=accountType,balanceAtDateDebit,balanceAtDateCredit`;
    const net = (r: Rec): number => (String(r.accountType) === "Posting" ? Math.abs(dec(r.balanceAtDateDebit)) - Math.abs(dec(r.balanceAtDateCredit)) : 0);
    switch (metric) {
      case "debit": return sum(tb, (r) => Math.max(0, net(r)));
      case "credit": return sum(tb, (r) => Math.max(0, -net(r)));
      // The balance fields of the customer and vendor resources: an independent read of what the old system says is owed, not a sum of the rows above.
      case "customers": return sum(`${base(e.id)}/customers?$select=balanceDue`, (r) => dec(r.balanceDue));
      case "vendors": return sum(`${base(e.id)}/vendors?$select=balance`, (r) => dec(r.balance));
      // No bank balance exists in API v2.0, so there is nothing to compare with.
      default: return null;
    }
  },
};
