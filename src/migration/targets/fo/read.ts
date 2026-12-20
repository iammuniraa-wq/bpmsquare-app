import { OnlineError, type ListId, type OnlineClient, type SourceCompany, type Totals } from "../../contract";
import { MAIN, parseFormat, type DimFormat } from "./dims";
import { roundTo } from "../../engine/decimal";

// Small reads over OData: lists for the Values tab, the set-up a load depends on, and the totals after a load.
// UNVERIFIED as a group: the public collection names below (the part after /data/), except CustomersV3, VendorsV2 and ReleasedProductsV2,
// which a real system answered. The field names are those of the entity definitions Microsoft publishes.

type Row = Record<string, unknown>;
const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const n = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);

export function path(set: string, o: { filter?: string; select?: string[]; company?: string | null } = {}): string {
  const filter = [o.company ? `dataAreaId eq ${q(o.company)}` : null, o.filter ?? null].filter(Boolean).join(" and ");
  // cross-company: without it OData answers only for the company of the signed-in application user.
  const parts = ["cross-company=true", filter ? `$filter=${encodeURIComponent(filter)}` : null, o.select ? `$select=${o.select.join(",")}` : null].filter(Boolean);
  return `/data/${set}?${parts.join("&")}`;
}

export async function list(client: OnlineClient, first: string, maxPages = 200): Promise<Row[]> {
  const out: Row[] = [];
  let next: string | null = first;
  for (let page = 0; next && page < maxPages; page++) {
    const body: { value?: Row[]; "@odata.nextLink"?: string } = await client.get(next);
    out.push(...(body.value ?? []));
    next = body["@odata.nextLink"] ?? null;
  }
  return out;
}

/** The fallback when the new system says no for good (no such list, no permission). An error worth trying again is passed on. */
export async function soft<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof OnlineError && !e.retryable) return fallback;
    throw e;
  }
}

// The currency is a convenience (the Companies tab falls back to the old system's), so a slow ledger read must not hold the connection test.
const LEDGER_WAIT_MS = 8_000;
const within = <T>(ms: number, work: Promise<T>, fallback: T): Promise<T> =>
  new Promise((done) => {
    const timer = setTimeout(() => done(fallback), ms);
    work.then((v) => { clearTimeout(timer); done(v); }, () => { clearTimeout(timer); done(fallback); });
  });

export async function companies(client: OnlineClient, ledgerWaitMs = LEDGER_WAIT_MS): Promise<SourceCompany[]> {
  const rows = await list(client, path("LegalEntities", { select: ["LegalEntityId", "Name"] }));
  const ledgers = await within<Row[]>(ledgerWaitMs, list(client, path("Ledgers", { select: ["LegalEntityId", "AccountingCurrency"] })), []);
  const currency = new Map(ledgers.map((l) => [str(l.LegalEntityId).toUpperCase(), str(l.AccountingCurrency) || null] as const));
  return rows.map((r) => ({ code: str(r.LegalEntityId), name: str(r.Name), currency: currency.get(str(r.LegalEntityId).toUpperCase()) ?? null }));
}

export async function ledger(client: OnlineClient, company: string): Promise<{ chart: string | null; currency: string | null }> {
  const rows = await soft(() => list(client, path("Ledgers", { filter: `LegalEntityId eq ${q(company)}`, select: ["LegalEntityId", "ChartOfAccounts", "AccountingCurrency"] })), []);
  const row = rows.find((r) => str(r.LegalEntityId).toUpperCase() === company.toUpperCase()) ?? null;
  return { chart: row ? str(row.ChartOfAccounts) || null : null, currency: row ? str(row.AccountingCurrency) || null : null };
}

/** The active formats of Financial dimension configuration for integrating applications. UNVERIFIED: the type names hold "Ledger" and "Default". */
export async function formats(client: OnlineClient): Promise<{ ledger: DimFormat | null; fallback: DimFormat | null }> {
  const rows = await soft(() => list(client, path("DimensionIntegrationFormats")), []);
  const active = rows.filter((r) => /^(yes|true|1)$/i.test(str(r.IsActive)));
  const pick = (re: RegExp, main: boolean): DimFormat | null => {
    const r = active.find((x) => re.test(str(x.DimensionFormatType)) && str(x.FinancialDimensionFormat).toLowerCase().includes(MAIN.toLowerCase()) === main);
    return r ? parseFormat(str(r.DimensionFormatName), str(r.FinancialDimensionFormat)) : null;
  };
  return { ledger: pick(/ledger/i, true), fallback: pick(/default/i, false) };
}

export async function sites(client: OnlineClient, company: string): Promise<{ warehouseSite: Map<string, string>; sites: Set<string> }> {
  const wh = await soft(() => list(client, path("Warehouses", { company, select: ["WarehouseId", "OperationalSiteId"] })), []);
  const st = await soft(() => list(client, path("OperationalSites", { company, select: ["SiteId"] })), []);
  return { warehouseSite: new Map(wh.map((w) => [str(w.WarehouseId), str(w.OperationalSiteId)] as const)), sites: new Set([...st.map((s) => str(s.SiteId)), ...wh.map((w) => str(w.OperationalSiteId))].filter(Boolean)) };
}

const mainOf = (display: string, fmt: DimFormat | null): string | null => {
  if (!display) return null;
  if (!fmt) return display;
  const at = fmt.segments.findIndex((s) => s.toLowerCase() === MAIN.toLowerCase());
  return display.split(fmt.delimiter)[Math.max(at, 0)] || null;
};

/** The general journal name to use and the fixed offset account it carries, when the client set one. */
export async function journalName(client: OnlineClient, company: string, wanted: string | null, fmt: DimFormat | null): Promise<{ name: string | null; offset: string | null }> {
  const rows = (await soft(() => list(client, path("JournalNames", { company })), [])).filter((r) => /daily/i.test(str(r.Type)));
  const row = (wanted ? rows.find((r) => str(r.Name).toLowerCase() === wanted.toLowerCase()) : rows.find((r) => /open|migr|^ob/i.test(str(r.Name))) ?? rows[0]) ?? null;
  const fixed = row && /ledger/i.test(str(row.OffsetAccountType) || "Ledger") ? mainOf(str(row.OffsetAccountDisplayValue), fmt) : null;
  return { name: wanted ?? (row ? str(row.Name) : null), offset: fixed };
}

export async function stockJournalName(client: OnlineClient, company: string, wanted: string | null, fmt: DimFormat | null): Promise<{ name: string | null; offset: string | null }> {
  const rows = await soft(() => list(client, path("InventoryMovementJournalNames", { company })), []);
  const row = (wanted ? rows.find((r) => str(r.JournalNameId).toLowerCase() === wanted.toLowerCase()) : rows.find((r) => /open|migr|^ob/i.test(str(r.JournalNameId))) ?? rows[0]) ?? null;
  return { name: wanted ?? (row ? str(row.JournalNameId) : null), offset: row ? mainOf(str(row.DefaultOffsetMainAccountIdDisplayValue), fmt) : null };
}

// ---- lists for the Values tab ------------------------------------------------------------------------------------------------------------

type ListSpec = { set: string; value: string; label: string | null; company: boolean };
const LISTS: Partial<Record<ListId, ListSpec>> = {
  currency: { set: "Currencies", value: "CurrencyCode", label: "Name", company: false },
  country: { set: "AddressCountryRegions", value: "CountryRegion", label: "ShortName", company: false },
  unit: { set: "UnitsOfMeasure", value: "UnitSymbol", label: "UnitDescription", company: false },
  payment_terms: { set: "PaymentTerms", value: "Name", label: "Description", company: true },
  customer_group: { set: "CustomerGroups", value: "CustomerGroupId", label: "Description", company: true },
  vendor_group: { set: "VendorGroups", value: "VendorGroupId", label: "Description", company: true },
  item_group: { set: "ProductGroups", value: "GroupId", label: "GroupName", company: true },
  warehouse: { set: "Warehouses", value: "WarehouseId", label: "WarehouseName", company: true },
  tax_group: { set: "TaxGroups", value: "TaxGroupCode", label: "Description", company: true },
  item_tax_group: { set: "TaxItemGroupHeadings", value: "TaxItemGroupCode", label: "Description", company: true },
  dimension_name: { set: "DimensionAttributes", value: "DimensionName", label: null, company: false },
};

export async function listValues(client: OnlineClient, id: ListId, company: string | null): Promise<{ value: string; label: string }[]> {
  const done = (rows: { value: string; label: string }[]): { value: string; label: string }[] => {
    const seen = new Map<string, { value: string; label: string }>();
    for (const r of rows) if (r.value && !seen.has(r.value)) seen.set(r.value, r);
    return [...seen.values()];
  };
  if (id === "main_account") {
    // Accounts belong to a chart: only those of the company's chart count. Without a company, every account of every chart.
    const chart = company ? (await ledger(client, company)).chart : null;
    if (company && !chart) return [];
    const rows = await soft(() => list(client, path("MainAccounts", { filter: chart ? `ChartOfAccounts eq ${q(chart)}` : undefined, select: ["MainAccountId", "Name"] })), []);
    return done(rows.map((r) => ({ value: str(r.MainAccountId), label: str(r.Name) })));
  }
  if (id === "dimension_value") {
    // Spelled as the copy spells a pair: Name=Value.
    const rows = await soft(() => list(client, path("FinancialDimensionValues", { select: ["FinancialDimension", "DimensionValue", "Description"] })), []);
    return done(rows.map((r) => ({ value: `${str(r.FinancialDimension)}=${str(r.DimensionValue)}`, label: str(r.Description) })));
  }
  const spec = LISTS[id];
  if (!spec) return [];
  const rows = await soft(() => list(client, path(spec.set, { company: spec.company ? company : null, select: [spec.value, ...(spec.label ? [spec.label] : [])] })), []);
  return done(rows.map((r) => ({ value: str(r[spec.value]), label: spec.label ? str(r[spec.label]) : "" })));
}

// ---- totals after a load -----------------------------------------------------------------------------------------------------------------

const round = (v: number): number => roundTo(v, 6);
// UNVERIFIED: that $filter takes * as a wildcard the way Microsoft Learn shows for "contains". The rows are checked again here, so a system that ignores it still gives the right sum.
const tagged = (tag: string): string => `Description eq ${q(`${tag} *`)}`;
const kindOf = (description: unknown, tag: string): string | null => (str(description).startsWith(`${tag} `) ? str(description).slice(tag.length + 1).split(" ")[0] : null);

/** Sums what this run's journals hold, found by the tag at the start of their description. Company currency. */
export async function totals(client: OnlineClient, company: string, tag: string): Promise<Totals> {
  const out: Totals = {};
  const journals = await soft<Row[] | null>(() => list(client, path("LedgerJournalHeaders", { company, filter: tagged(tag), select: ["JournalBatchNumber", "Description"] })), null);
  if (journals) {
    const sum = { debit: 0, credit: 0, customers: 0, vendors: 0, bank: 0 };
    let read = true;
    for (const j of journals) {
      const kind = kindOf(j.Description, tag);
      if (!kind || !["ledger_balances", "customer_invoices", "vendor_invoices", "bank_balances"].includes(kind)) continue;
      const lines = await soft<Row[] | null>(() => list(client, path("LedgerJournalLines", {
        company, filter: `JournalBatchNumber eq ${q(str(j.JournalBatchNumber))}`, select: ["AccountType", "DebitAmount", "CreditAmount", "ExchRate"],
      })), null);
      if (!lines) { read = false; break; }
      for (const l of lines) {
        const rate = n(l.ExchRate);
        const lcy = (v: unknown): number => (rate && rate !== 100 ? (n(v) * rate) / 100 : n(v));
        const type = str(l.AccountType).toLowerCase();
        if (kind === "ledger_balances") { sum.debit += n(l.DebitAmount); sum.credit += n(l.CreditAmount); }
        else if (kind === "customer_invoices" && type.startsWith("cust")) sum.customers += lcy(l.DebitAmount) - lcy(l.CreditAmount);
        else if (kind === "vendor_invoices" && type.startsWith("vend")) sum.vendors += lcy(l.CreditAmount) - lcy(l.DebitAmount);
        else if (kind === "bank_balances" && type === "bank") sum.bank += lcy(l.DebitAmount) - lcy(l.CreditAmount);
      }
    }
    if (read) Object.assign(out, { debit: round(sum.debit), credit: round(sum.credit), customers: round(sum.customers), vendors: round(sum.vendors), bank: round(sum.bank) });
  }
  const stockJournals = await soft<Row[] | null>(() => list(client, path("InventoryMovementJournalHeaders", { company, filter: tagged(tag), select: ["JournalNumber", "Description"] })), null);
  if (stockJournals) {
    let stock = 0;
    let read = true;
    for (const j of stockJournals) {
      if (kindOf(j.Description, tag) !== "stock_on_hand") continue;
      const lines = await soft<Row[] | null>(() => list(client, path("InventoryMovementJournalEntriesV3", { company, filter: `JournalNumber eq ${q(str(j.JournalNumber))}`, select: ["CostAmount"] })), null);
      if (!lines) { read = false; break; }
      for (const l of lines) stock += n(l.CostAmount);
    }
    if (read) out.stock = round(stock);
  }
  return out;
}
