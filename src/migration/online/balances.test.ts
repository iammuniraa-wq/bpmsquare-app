import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import type { FetchLike } from "../contract";
import { bcSource } from "../sources/bc";
import { foSource } from "../sources/fo";
import { createOnlineClient } from "./client";
import { encodeState, MAX_CURSOR_CHARS, parseState } from "./odata";
import { parseCsv, readZip } from "./dmf";

type Call = { url: string; init?: RequestInit };
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const FO = { url: "https://acme-uat.sandbox.operations.dynamics.com", directory_id: "contoso.com", client_id: "app" };
const BC = { url: "Production", directory_id: "contoso.com", client_id: "app" };
const secrets = { client_secret: "s3cret-value" };
const dec = (u: string): string => decodeURIComponent(u);

function rig(handler: (u: string, call: Call, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("login.microsoftonline.com")) return json({ access_token: "tok", expires_in: 3600 });
    return handler(dec(url), { url, init }, init);
  };
  return { calls, fetch };
}

/** A zip with stored or deflated entries, as F&O's package is. */
function zip(files: Record<string, string>, deflate = false): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameB = enc.encode(name), raw = enc.encode(text), data = deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const local = new Uint8Array(30 + nameB.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(8, deflate ? 8 : 0, true); lv.setUint32(18, data.length, true); lv.setUint32(22, raw.length, true); lv.setUint16(26, nameB.length, true);
    local.set(nameB, 30);
    const cen = new Uint8Array(46 + nameB.length), cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(10, deflate ? 8 : 0, true); cv.setUint32(20, data.length, true); cv.setUint32(24, raw.length, true); cv.setUint16(28, nameB.length, true); cv.setUint32(42, offset, true);
    cen.set(nameB, 46);
    parts.push(local, data); central.push(cen);
    offset += local.length + data.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, central.length, true); ev.setUint16(10, central.length, true); ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

describe("zip and csv", () => {
  it("reads stored and deflated entries and quoted csv", () => {
    for (const d of [false, true]) {
      const files = readZip(zip({ "a/Manifest.xml": "<x/>", "Open.csv": 'Account,Note\nC1,"a, ""b"""\n' }, d));
      expect([...files.keys()]).toEqual(["a/Manifest.xml", "Open.csv"]);
      expect(parseCsv(new TextDecoder().decode(files.get("Open.csv")))).toEqual([["Account", "Note"], ["C1", 'a, "b"']]);
    }
  });
});

describe("cursor state", () => {
  it("round-trips and refuses a runaway size", () => {
    expect(parseState(encodeState({ link: "https://x", acc: { a: [1, 2] } }))).toEqual({ link: "https://x", acc: { a: [1, 2] } });
    expect(parseState("https://x/next")).toBeNull();
    const acc = Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`${"k".repeat(40)}${i}`, [1, 1] as [number, number]]));
    expect(JSON.stringify({ acc }).length).toBeGreaterThan(MAX_CURSOR_CHARS);
    expect(() => encodeState({ acc })).toThrow(/too many/);
  });
});

describe("F&O balances", () => {
  const dimValues = { value: [{ FinancialDimension: "Department", DimensionValue: "010" }, { FinancialDimension: "CostCenter", DimensionValue: "200" }] };
  const entries1 = { value: [
    { AccountingDate: "2025-01-10T00:00:00Z", LedgerAccount: "110110-010-200", AccountingCurrencyAmount: 100, IsCredit: false },
    { AccountingDate: "2025-02-10T00:00:00Z", LedgerAccount: "110110-010-200", AccountingCurrencyAmount: -30, IsCredit: true }], "@odata.nextLink": `${FO.url}/data/GeneralJournalAccountEntries?page2` };
  const entries2 = { value: [{ AccountingDate: "2025-02-11T00:00:00Z", LedgerAccount: "400100-", AccountingCurrencyAmount: 70, IsCredit: true }] };
  const h = (u: string): Response => (u.includes("FinancialDimensionValues") ? json(dimValues) : u.includes("page2") ? json(entries2) : json(entries1));

  it("sums the journal entries across pages with the sums in the cursor and names the dimensions", async () => {
    const r = rig(h);
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    const first = await foSource.read(client, "ledger_balances", { company: "usmf", cutover: "2025-12-31", cursor: null });
    expect(first.rows).toEqual([]);
    expect(parseState(first.next)?.link).toBe(`${FO.url}/data/GeneralJournalAccountEntries?page2`);
    expect(dec(r.calls.find((c) => c.url.includes("GeneralJournalAccountEntries"))!.url)).toContain("dataAreaId eq 'usmf' and AccountingDate le 2025-12-31");
    const last = await foSource.read(client, "ledger_balances", { company: "usmf", cutover: "2025-12-31", cursor: first.next });
    expect(last.next).toBeNull();
    expect(last.rows).toEqual([
      { MainAccount: "110110", Dimensions: "Department=010;CostCenter=200", Debit: 70, Credit: 0 },
      { MainAccount: "400100", Dimensions: null, Debit: 0, Credit: 70 },
    ]);
  });

  it("groups history by month", async () => {
    const r = rig(h);
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    const first = await foSource.read(client, "ledger_history", { company: "usmf", cutover: null, cursor: null });
    const last = await foSource.read(client, "ledger_history", { company: "usmf", cutover: null, cursor: first.next });
    expect(last.rows.map((x) => [x.Period, x.MainAccount, x.Debit, x.Credit])).toEqual([["2025-01-01", "110110", 100, 0], ["2025-02-01", "110110", 0, 30], ["2025-02-01", "400100", 0, 70]]);
  });

  it("says in plain words when a dimension value cannot be named", async () => {
    const r = rig((u) => (u.includes("FinancialDimensionValues")
      ? json({ value: [{ FinancialDimension: "Department", DimensionValue: "010" }, { FinancialDimension: "Region", DimensionValue: "010" }] }) : json(entries2.value.length ? { value: [{ AccountingDate: "2025-01-01", LedgerAccount: "1100-010", AccountingCurrencyAmount: 5, IsCredit: false }] } : {})));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    await expect(foSource.read(client, "ledger_balances", { company: "usmf", cutover: null, cursor: null })).rejects.toThrow(/more than one dimension \(Department, Region\)/);
  });

  it("gives customers their dimensions as Name=Value and the confirmed column names", async () => {
    const r = rig((u) => (u.includes("FinancialDimensionValues") ? json(dimValues) : json({ value: [{ CustomerAccount: "C1", OrganizationName: "One", DefaultDimensionDisplayValue: "010-200" }] })));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    const res = await foSource.read(client, "customers", { company: "usmf", cutover: null, cursor: null });
    expect(res.rows[0]).toMatchObject({ CustomerAccount: "C1", Dimensions: "Department=010;CostCenter=200" });
    expect(foSource.columns("vendors")).toMatchObject({ phone: "PrimaryPhoneNumber", email: "PrimaryEmailAddress" });
    expect(foSource.columns("items")).toMatchObject({ name: "SearchName", group: "ProductGroupId" });
  });

  it("reads dimension values of the company and the shared ones", async () => {
    const r = rig(() => json({ value: [{ FinancialDimension: "Department", DimensionValue: "010", Description: "Sales" }] }));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    const res = await foSource.read(client, "dimension_values", { company: "usmf", cutover: null, cursor: null });
    expect(dec(r.calls.at(-1)!.url)).toContain("LegalEntityId eq 'usmf' or LegalEntityId eq ''");
    expect(res.rows[0]).toEqual({ FinancialDimension: "Department", DimensionValue: "010", Description: "Sales" });
  });
});

describe("F&O package export", () => {
  const csv = "CustomerAccount,Invoice,TransDate,DueDate,CurrencyCode,AmountCur,AmountMST\nC1,INV1,2025-01-01,2025-02-01,USD,100,100\nC1,INV2,2025-01-05,2025-02-05,EUR,-20,-22\n";
  const url = "https://acct.blob.core.windows.net/dmf/p.zip?sig=abc";
  function handler(status: () => string, project = true) {
    return (u: string, call: Call): Response => {
      if (u.endsWith("ExportToPackage")) return project ? json({ value: { value: "EXEC-1" } }) : json({ error: { message: "Error", innererror: { message: "Definition group BPMSQ-OPEN-CUSTOMER does not exist" } } }, 400);
      if (u.endsWith("GetExecutionSummaryStatus")) return json({ value: status() });
      if (u.endsWith("GetExportedPackageUrl")) return json({ value: { value: url } });
      if (call.url.startsWith("https://acct.blob")) return new Response(zip({ "Customer open.csv": csv, "Manifest.xml": "<m/>" }, true) as BodyInit);
      return json({});
    };
  }

  it("starts, waits without rows, then returns the records once", async () => {
    let status = "Executing";
    const r = rig(handler(() => status));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    const ctx = { company: "usmf", cutover: null };
    const a = await foSource.read(client, "customer_invoices", { ...ctx, cursor: null });
    expect(a.rows).toEqual([]);
    expect(parseState(a.next)).toMatchObject({ wait: true, exec: "EXEC-1" });
    const body = JSON.parse(String(r.calls.find((c) => dec(c.url).endsWith("ExportToPackage"))!.init?.body));
    expect(body).toMatchObject({ definitionGroupId: "BPMSQ-OPEN-CUSTOMER", legalEntityId: "usmf" });
    const b = await foSource.read(client, "customer_invoices", { ...ctx, cursor: a.next });
    expect(b.rows).toEqual([]);
    expect(parseState(b.next)).toMatchObject({ wait: true, exec: "EXEC-1" });
    status = "Succeeded";
    const c = await foSource.read(client, "customer_invoices", { ...ctx, cursor: b.next });
    expect(c.next).toBeNull();
    expect(c.rows).toEqual([
      { Party: "C1", Invoice: "INV1", TransDate: "2025-01-01", DueDate: "2025-02-01", CurrencyCode: "USD", Amount: 100, AmountLcy: 100, Description: null },
      { Party: "C1", Invoice: "INV2", TransDate: "2025-01-05", DueDate: "2025-02-05", CurrencyCode: "EUR", Amount: -20, AmountLcy: -22, Description: null },
    ]);
    const signed = r.calls.find((x) => x.url.startsWith("https://acct.blob"))!;
    expect((signed.init?.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it("turns the vendor sign around and sums stock and bank", async () => {
    const r = rig((u) => {
      if (u.endsWith("ExportToPackage")) return json({ value: "E" });
      if (u.endsWith("GetExecutionSummaryStatus")) return json({ value: "Succeeded" });
      if (u.endsWith("GetExportedPackageUrl")) return json({ value: JSON.stringify({ BlobUrl: url }) });
      return new Response(zip({ "a.csv": "VendorAccount,Invoice,AmountCur,AmountMST\nV1,B1,-50,-50\n" }) as BodyInit);
    });
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    const res = await foSource.read(client, "vendor_invoices", { company: "usmf", cutover: null, cursor: JSON.stringify({ wait: true, exec: "E", step: "export" }) });
    expect(res.rows[0]).toMatchObject({ Party: "V1", Amount: 50, AmountLcy: 50 });
  });

  it("sums stock per item and warehouse", async () => {
    const r = rig((u) => {
      if (u.endsWith("GetExecutionSummaryStatus")) return json({ value: "Succeeded" });
      if (u.endsWith("GetExportedPackageUrl")) return json({ value: url });
      return new Response(zip({ "a.csv": "ItemId,InventLocationId,PhysicalInvent,CostAmount\nI1,W1,3,30\nI1,W1,2,20\nI2,W1,0,0\n" }) as BodyInit);
    });
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    const res = await foSource.read(client, "stock_on_hand", { company: "usmf", cutover: null, cursor: JSON.stringify({ wait: true, exec: "E" }) });
    expect(res.rows).toEqual([{ Item: "I1", Warehouse: "W1", Location: null, Batch: null, Quantity: 5, Value: 50 }]);
  });

  it("names the data project to create when it does not exist", async () => {
    const r = rig(handler(() => "Succeeded", false));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    const e = await foSource.read(client, "customer_invoices", { company: "usmf", cutover: null, cursor: null }).catch((x: unknown) => x as Error);
    expect((e as Error).message).toContain("Create the export data project BPMSQ-OPEN-CUSTOMER");
    expect((e as Error).message).toContain("CSV format");
  });

  it("stops with the status when the export failed", async () => {
    const r = rig(handler(() => "Failed"));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    await expect(foSource.read(client, "customer_invoices", { company: "usmf", cutover: null, cursor: JSON.stringify({ wait: true, exec: "E" }) })).rejects.toThrow(/status Failed/);
  });

  it("gives no control totals", async () => {
    const r = rig(() => json({}));
    const client = await createOnlineClient({ product: "fo", config: FO, secrets, fetch: r.fetch });
    for (const m of ["debit", "credit", "customers", "vendors", "stock", "bank"] as const) expect(await foSource.total(client, m, { company: "usmf", cutover: null })).toBeNull();
  });
});

describe("Business Central open documents, history and totals", () => {
  const link = (s: string): string => `https://api.businesscentral.dynamics.com/v2.0/Production/api/v2.0/companies(c-1)/${s}`;
  const handler = (u: string): Response => {
    if (u.endsWith("/companies?$select=id,name")) return json({ value: [{ id: "c-1", name: "CRONUS" }] });
    if (u.includes("/companyInformation")) return json({ value: [{ currencyCode: "GBP" }] });
    if (u.includes("/paymentTerms") || u.includes("/locations") || u.includes("/dimensions?")) return json({ value: [] });
    if (u.includes("/salesInvoices?")) return json({ value: [
      { number: "SI1", customerNumber: "C1", invoiceDate: "2025-01-01", dueDate: "2025-02-01", currencyCode: "", remainingAmount: 80, totalAmountIncludingTax: 100, dimensionSetLines: [{ code: "DEPT", valueCode: "SALES" }] },
      { number: "SI2", customerNumber: "C1", invoiceDate: "2025-01-02", dueDate: "2025-02-02", currencyCode: "USD", remainingAmount: 50, totalAmountIncludingTax: 100 }] });
    if (u.includes("/generalLedgerEntries?") && u.includes("documentNumber eq 'SI2'")) return json({ value: [{ debitAmount: 90, creditAmount: 0 }] });
    if (u.includes("/salesCreditMemos?")) return json({ value: [{ number: "CM1", customerNumber: "C1", creditMemoDate: "2025-01-05", currencyCode: "", totalAmountIncludingTax: 20 }] });
    if (u.includes("/purchaseInvoices?")) return json({ value: [{ number: "PI1", vendorNumber: "V1", invoiceDate: "2025-01-01", currencyCode: "GBP", totalAmountIncludingTax: 40 }] });
    if (u.includes("/purchaseCreditMemos?")) return json({ value: [] });
    if (u.includes("/generalLedgerEntries?") && u.includes("skip")) return json({ value: [{ postingDate: "2025-02-03", accountNumber: "1000", debitAmount: 0, creditAmount: 10 }] });
    if (u.includes("/generalLedgerEntries?")) return json({ value: [
      { postingDate: "2025-01-03", accountNumber: "1000", debitAmount: 100, creditAmount: 0, dimensionSetLines: [{ code: "DEPT", valueCode: "SALES" }] },
      { postingDate: "2025-01-20", accountNumber: "1000", debitAmount: 0, creditAmount: 40, dimensionSetLines: [{ code: "DEPT", valueCode: "SALES" }] }], "@odata.nextLink": link("generalLedgerEntries?skip=1") });
    if (u.includes("/customers?")) return json({ value: [{ balanceDue: 70.5 }, { balanceDue: 10 }] });
    if (u.includes("/vendors?")) return json({ value: [{ balance: 40 }] });
    if (u.includes("/trialBalance")) return json({ value: [{ accountType: "Posting", balanceAtDateDebit: "1,000.50", balanceAtDateCredit: "0" }, { accountType: "Posting", balanceAtDateDebit: "0", balanceAtDateCredit: "-1000.50" }] });
    return json({ value: [] });
  };
  const open = async () => createOnlineClient({ product: "bc", config: BC, secrets, fetch: rig(handler).fetch });

  it("reads open sales invoices then credit memos as negative, and derives the foreign amount from the ledger", async () => {
    const client = await open();
    const ctx = { company: "CRONUS", cutover: null };
    const a = await bcSource.read(client, "customer_invoices", { ...ctx, cursor: null });
    expect(a.rows).toEqual([
      { number: "SI1", party: "C1", date: "2025-01-01", dueDate: "2025-02-01", currencyCode: "GBP", amount: 80, amountLcy: 80, dimensions: "DEPT=SALES" },
      { number: "SI2", party: "C1", date: "2025-01-02", dueDate: "2025-02-02", currencyCode: "USD", amount: 50, amountLcy: 45, dimensions: null },
    ]);
    expect(parseState(a.next)).toMatchObject({ part: "memo" });
    const b = await bcSource.read(client, "customer_invoices", { ...ctx, cursor: a.next });
    expect(b.rows).toEqual([{ number: "CM1", party: "C1", date: "2025-01-05", dueDate: null, currencyCode: "GBP", amount: -20, amountLcy: -20, dimensions: null }]);
    expect(b.next).toBeNull();
  });

  it("reads purchase invoices at their full amount", async () => {
    const client = await open();
    const a = await bcSource.read(client, "vendor_invoices", { company: "CRONUS", cutover: null, cursor: null });
    expect(a.rows[0]).toMatchObject({ number: "PI1", party: "V1", amount: 40, amountLcy: 40 });
  });

  it("builds monthly history from general ledger entries with the sums in the cursor", async () => {
    const client = await open();
    const ctx = { company: "CRONUS", cutover: "2025-12-31" };
    const a = await bcSource.read(client, "ledger_history", { ...ctx, cursor: null });
    expect(a.rows).toEqual([]);
    expect(parseState(a.next)?.link).toContain("skip=1");
    const b = await bcSource.read(client, "ledger_history", { ...ctx, cursor: a.next });
    expect(b.rows).toEqual([
      { period: "2025-01-01", accountNumber: "1000", dimensions: "DEPT=SALES", debit: 60, credit: 0 },
      { period: "2025-02-01", accountNumber: "1000", dimensions: null, debit: 0, credit: 10 },
    ]);
  });

  it("reads trial balance strings, gives no bank rows and the independent totals", async () => {
    const client = await open();
    const ctx = { company: "CRONUS", cutover: "2025-12-31" };
    const tb = await bcSource.read(client, "ledger_balances", { ...ctx, cursor: null });
    expect(tb.rows).toEqual([{ number: null, debit: 1000.5, credit: 0 }, { number: null, debit: 0, credit: 1000.5 }]);
    expect(await bcSource.read(client, "bank_balances", { ...ctx, cursor: null })).toEqual({ rows: [], next: null });
    expect(await bcSource.total(client, "debit", ctx)).toBe(1000.5);
    expect(await bcSource.total(client, "credit", ctx)).toBe(1000.5);
    expect(await bcSource.total(client, "customers", ctx)).toBe(80.5);
    expect(await bcSource.total(client, "vendors", ctx)).toBe(40);
    expect(await bcSource.total(client, "bank", ctx)).toBeNull();
    expect(await bcSource.total(client, "stock", ctx)).toBeNull();
    expect(bcSource.ownTotals).toEqual(["debit", "credit", "customers", "vendors"]);
    expect(foSource.ownTotals).toEqual([]);
  });
});
