import { OnlineError } from "../contract";
import type { ObjectId, OnlineClient, SourceRow } from "../contract";
import { packageStep, pickColumn } from "../online/dmf";
import type { ExportProject } from "../online/dmf";
import { all, dec, encodeState, lit, page, parseState, exact } from "../online/odata";

// Finance & Operations as the old system: what the public entities cannot give as rows (balances, open transactions, stock, bank).
//  - Ledger balances and monthly history: GeneralJournalAccountEntries read page by page; the sums per account and dimension live in the cursor and
//    the finished rows come out on the last page.
//  - Open customer and vendor transactions, stock on hand, bank: a named export data project run through the data management package API.

const SEP = "-";

// ---- dimension names -----------------------------------------------------------------------------------------------------------------

const dimCache = new WeakMap<OnlineClient, Map<string, Map<string, Set<string>>>>();

/** Value -> the dimensions that carry it, for one company (values of all companies count too). FinancialDimensionValue columns are from the CDM entity; the set name is UNVERIFIED. */
export async function dimensionValues(client: OnlineClient, company: string): Promise<Map<string, Set<string>>> {
  let m = dimCache.get(client);
  if (!m) dimCache.set(client, (m = new Map()));
  const known = m.get(company);
  if (known) return known;
  const rows = await all(client, `/data/FinancialDimensionValues?$filter=${encodeURIComponent(`LegalEntityId eq ${lit(company)} or LegalEntityId eq ''`)}&$select=FinancialDimension,DimensionValue`);
  const map = new Map<string, Set<string>>();
  for (const r of rows) {
    const v = String(r.DimensionValue ?? ""), n = String(r.FinancialDimension ?? "");
    if (!v || !n) continue;
    if (!map.has(v)) map.set(v, new Set());
    map.get(v)!.add(n);
  }
  m.set(company, map);
  return map;
}

/** "Name=Value;Name=Value" out of the segments of a display value such as "010-200-". Empty segments are skipped. */
export function dimensionText(segments: string[], map: Map<string, Set<string>>): string | null {
  const parts: string[] = [];
  for (const seg of segments.map((s) => s.trim()).filter(Boolean)) {
    const names = map.get(seg);
    if (!names || names.size === 0) throw new OnlineError(`The dimension value ${seg} is not in the list of financial dimension values, so its dimension cannot be named.`, 422);
    if (names.size > 1) throw new OnlineError(`The dimension value ${seg} exists in more than one dimension (${[...names].join(", ")}), so its dimension cannot be told from the account text. Use Files for this company.`, 422);
    parts.push(`${[...names][0]}=${seg}`);
  }
  return parts.length ? parts.join(";") : null;
}

/** The default-dimension display value of a master record or order ("010-200"), as text with names. */
export async function defaultDimensions(client: OnlineClient, company: string, display: unknown): Promise<string | null> {
  const text = typeof display === "string" ? display.trim() : "";
  if (!text) return null;
  return dimensionText(text.split(SEP), await dimensionValues(client, company));
}

// ---- ledger --------------------------------------------------------------------------------------------------------------------------

const month = (date: string): string => `${date.slice(0, 7)}-01`;

/** One page of journal account entries added into the running sums. UNVERIFIED: the set name GeneralJournalAccountEntries and the column dataAreaId (the CDM entity lists DataArea); the other columns are from the CDM entity page. */
export async function ledgerStep(client: OnlineClient, object: Extract<ObjectId, "ledger_balances" | "ledger_history">, ctx: { company: string; cutover: string | null; cursor: string | null }):
  Promise<{ rows: SourceRow[]; next: string | null }> {
  const state = parseState(ctx.cursor) ?? { acc: {} };
  const acc = state.acc ?? {};
  const filters = [`dataAreaId eq ${lit(ctx.company)}`, ...(ctx.cutover ? [`AccountingDate le ${ctx.cutover}T23:59:59Z`] : [])];
  const q = `cross-company=true&$filter=${encodeURIComponent(filters.join(" and "))}&$select=AccountingDate,LedgerAccount,AccountingCurrencyAmount,IsCredit`;
  const p = await page(client, `/data/GeneralJournalAccountEntries?${q}`, state.link ?? null);
  const dims = await dimensionValues(client, ctx.company);
  for (const e of p.value) {
    const display = String(e.LedgerAccount ?? "");
    const [main, ...rest] = display.split(SEP);
    if (!main) continue;
    const amount = Math.abs(dec(e.AccountingCurrencyAmount));
    const credit = e.IsCredit === true || String(e.IsCredit).toLowerCase() === "yes";
    const when = object === "ledger_history" ? month(String(e.AccountingDate ?? "").slice(0, 10)) : "";
    const key = [when, main.trim(), dimensionText(rest, dims) ?? ""].join("\u0001");
    const cur = (acc[key] ??= [0, 0]);
    cur[credit ? 1 : 0] += amount;
  }
  if (p.next) return { rows: [], next: encodeState({ link: p.next, acc }) };
  const rows: SourceRow[] = [];
  for (const [key, [d, c]] of Object.entries(acc)) {
    const [when, main, dimensions] = key.split("\u0001");
    const net = exact(d - c);
    if (net === 0) continue;
    rows.push({ ...(object === "ledger_history" ? { Period: when } : {}), MainAccount: main, Dimensions: dimensions || null, Debit: net > 0 ? net : 0, Credit: net < 0 ? -net : 0 });
  }
  return { rows, next: null };
}

// ---- packages ------------------------------------------------------------------------------------------------------------------------

type Pkg = { project: ExportProject; convert: (r: Record<string, string>[]) => SourceRow[] };
const col = (r: Record<string, string>, ...names: string[]): string | null => pickColumn(r, names);
const numOf = (r: Record<string, string>, ...names: string[]): number => dec(col(r, ...names));

/** One invoice number can be open more than once (two currencies, instalments): the later ones get "-2", "-3", or they would overwrite each other. */
function unrepeated(rows: SourceRow[]): SourceRow[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const key = `${r.Party}\u0001${r.Invoice}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n > 1 ? { ...r, Invoice: `${r.Invoice}-${n}` } : r;
  });
}

const openTransactions = (who: "customer" | "vendor"): Pkg => {
  const sign = who === "vendor" ? -1 : 1;
  return {
  project: {
    name: who === "customer" ? "BPMSQ-OPEN-CUSTOMER" : "BPMSQ-OPEN-VENDOR",
    what: `open ${who} transactions`,
    entities: `add the entity that lists the open ${who} transactions (not settled), with the columns ${who} account, voucher or invoice, date, due date, currency, open amount in the transaction currency and open amount in the company currency`,
  },
  // UNVERIFIED: the column names of the export; these are the usual headers and the match ignores case, spaces and underscores.
  convert: (rows) => unrepeated(rows.map((r) => ({
    Party: col(r, "CustomerAccount", "VendorAccount", "AccountNum", "Account"), Invoice: col(r, "Invoice", "InvoiceId", "Voucher"), TransDate: col(r, "TransDate", "Date", "InvoiceDate"),
    DueDate: col(r, "DueDate"), CurrencyCode: col(r, "CurrencyCode", "Currency"),
    // F&O keeps what we owe a vendor as a negative number; the common model has it positive.
    Amount: sign * numOf(r, "AmountCur", "OpenAmountCur", "Amount", "OpenAmount"),
    AmountLcy: sign * numOf(r, "AmountMST", "OpenAmountMST", "OpenAmountLcy"), Description: col(r, "Txt", "Description"),
  }))),
  };
};

const PACKAGES: Partial<Record<ObjectId, Pkg>> = {
  customer_invoices: openTransactions("customer"),
  vendor_invoices: openTransactions("vendor"),
  stock_on_hand: {
    project: { name: "BPMSQ-ON-HAND", what: "stock on hand", entities: "add the entity that lists on-hand inventory by item, warehouse, location and batch, with the columns item, warehouse, location, batch, physical quantity and cost amount" },
    // Summed per item, warehouse, location and batch.
    convert: (rows) => {
      const sums = new Map<string, SourceRow>();
      for (const r of rows) {
        const row = { Item: col(r, "ItemId", "ItemNumber"), Warehouse: col(r, "InventLocationId", "WarehouseId", "Warehouse"), Location: col(r, "WMSLocationId", "LocationId", "Location"), Batch: col(r, "InventBatchId", "BatchNumber", "Batch") };
        const key = Object.values(row).join("\u0001");
        const prev = sums.get(key) ?? { ...row, Quantity: 0, Value: 0 };
        prev.Quantity = (prev.Quantity as number) + numOf(r, "PhysicalInvent", "PhysicalQuantity", "AvailPhysical", "Quantity");
        prev.Value = (prev.Value as number) + numOf(r, "CostAmount", "PostedValue", "Value");
        sums.set(key, prev);
      }
      return [...sums.values()].filter((r) => r.Quantity !== 0 || r.Value !== 0);
    },
  },
  bank_balances: {
    project: { name: "BPMSQ-BANK", what: "bank transactions", entities: "add the entity that lists bank account transactions, with the columns bank account, currency, amount in the transaction currency and amount in the company currency" },
    // The balance is the sum of all transactions per bank account and currency.
    convert: (rows) => {
      const sums = new Map<string, SourceRow>();
      for (const r of rows) {
        const row = { Bank: col(r, "AccountID", "BankAccount", "BankAccountId"), CurrencyCode: col(r, "CurrencyCode", "Currency") };
        const key = Object.values(row).join("\u0001");
        const prev = sums.get(key) ?? { ...row, Amount: 0, AmountLcy: 0 };
        prev.Amount = exact((prev.Amount as number) + numOf(r, "AmountCur", "Amount"));
        prev.AmountLcy = exact((prev.AmountLcy as number) + numOf(r, "AmountMST", "AmountLcy"));
        sums.set(key, prev);
      }
      return [...sums.values()];
    },
  },
};

export const packageObjects = (): ObjectId[] => Object.keys(PACKAGES) as ObjectId[];

export async function packageRead(client: OnlineClient, object: ObjectId, ctx: { company: string; cursor: string | null }): Promise<{ rows: SourceRow[]; next: string | null }> {
  const pkg = PACKAGES[object];
  if (!pkg) return { rows: [], next: null };
  return packageStep(client, pkg.project, ctx.company, parseState(ctx.cursor), pkg.convert);
}

