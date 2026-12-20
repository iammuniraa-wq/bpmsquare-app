import { describe, expect, it } from "vitest";
import type { CheckContext, CompanyMap, FieldRule, ListId, ObjectId, SourceRow } from "../contract";
import { SEP, refId } from "../contract";
import { OBJECT_BY_ID } from "../model/objects";
import { checkRows, collectRefs, defaultFields, rowKey, rowTitle, splitEscaped } from "./check";

const company = (old_code: string, o: Partial<CompanyMap> = {}): CompanyMap => ({
  old_code, old_name: old_code, old_currency: "SEK", mode: "as_is", new_code: old_code, new_name: old_code, new_currency: "SEK", key_prefix: "", restart_numbers: false, ...o,
});

// AX 2012 style columns (CUSTTABLE and friends).
const AX: Partial<Record<ObjectId, Record<string, string | null>>> = {
  customers: {
    number: "ACCOUNTNUM", name: "NAME", group: "CUSTGROUP", currency: "CURRENCY", payment_terms: "PAYMTERMID", tax_group: "TAXGROUP", tax_number: "VATNUM", address: "STREET",
    city: "CITY", postcode: "ZIPCODE", country: "COUNTRYREGIONID", phone: "PHONE", email: "EMAIL", credit_limit: "CREDITMAX", blocked: "BLOCKED", dimensions: "DIMENSIONS",
  },
  customer_invoices: {
    number: "INVOICE", party: "ACCOUNTNUM", date: "TRANSDATE", due_date: "DUEDATE", description: "TXT", currency: "CURRENCYCODE", amount: "AMOUNTCUR", amount_lcy: "AMOUNTMST", dimensions: "DIMENSIONS",
  },
  main_accounts: { number: "MAINACCOUNTID", name: "NAME", type: "TYPE", blocked: "BLOCKED" },
  ledger_balances: { account: "MAINACCOUNTID", dimensions: "DIMENSIONS", debit: "DEBIT", credit: "CREDIT" },
  customer_groups: { code: "CUSTGROUP", name: "NAME" },
  dimension_values: { dimension: "DIMENSION", value: "NUM", name: "DESCRIPTION" },
  sales_orders: {
    number: "SALESID", party: "CUSTACCOUNT", order_date: "CREATEDDATETIME", delivery_date: "DELIVERYDATE", reference: "CUSTOMERREF", currency: "CURRENCYCODE",
    payment_terms: "PAYMENT", warehouse: "INVENTLOCATIONID", dimensions: null,
  },
  sales_order_lines: {
    order: "SALESID", line: "LINENUM", item: "ITEMID", description: "NAME", quantity: "REMAINSALESPHYSICAL", unit: "SALESUNIT", price: "SALESPRICE", discount_pct: "LINEPERCENT",
    warehouse: null, tax_group: "TAXITEMGROUP", dimensions: null,
  },
  bank_balances: { bank: "ACCOUNTID", currency: "CURRENCYCODE", amount: "AMOUNTCUR", amount_lcy: "AMOUNTMST" },
};
// NAV style columns (quoted names with spaces and dots replaced by the pack's aliases).
const NAV_VENDOR = {
  number: "No_", name: "Name", group: "Vendor Posting Group", currency: "Currency Code", payment_terms: "Payment Terms Code", tax_group: "VAT Bus_ Posting Group",
  tax_number: "VAT Registration No_", address: "Address", city: "City", postcode: "Post Code", country: "Country_Region Code", phone: "Phone No_", email: "E-Mail", blocked: "Blocked",
  dimensions: "Dimensions",
};

const ALL: ObjectId[] = ["main_accounts", "dimension_values", "payment_terms", "customer_groups", "vendor_groups", "customers", "vendors", "items", "bank_accounts",
  "sales_orders", "sales_order_lines", "customer_invoices", "ledger_balances", "bank_balances"];

function ctx(object: ObjectId, o: Partial<CheckContext> & { columns?: Record<string, string | null>; user?: [ListId, string, string][]; exists?: [ListId, string[]][] } = {}): CheckContext {
  const values = new Map<ListId, Map<string, string>>();
  for (const [list, old, nv] of o.user ?? []) values.set(list, (values.get(list) ?? new Map()).set(old, nv));
  return {
    object, target: "fo", companies: [company("NOR"), company("SWE")],
    fields: defaultFields(object, o.columns ?? AX[object] ?? {}),
    values, existing: new Map((o.exists ?? []).map(([l, v]) => [l, new Set(v)])), included: new Set(ALL), refs: new Map(), taken: new Map(),
    ...Object.fromEntries(Object.entries(o).filter(([k]) => !["columns", "user", "exists"].includes(k))),
  };
}
const row = (old_company: string, object: ObjectId, fields: FieldRule[], raw: SourceRow) => ({ old_company, old_key: rowKey(object, fields, raw), raw });
const rowsOf = (c: CheckContext, list: [string, SourceRow][]) => list.map(([co, raw]) => row(co, c.object, c.fields, raw));

const cust = (o: SourceRow = {}): SourceRow => ({
  ACCOUNTNUM: "10042 ", NAME: "  Nordisk Stål AB ", CUSTGROUP: "DOM", CURRENCY: "SEK", PAYMTERMID: "N30", TAXGROUP: "SE25", VATNUM: "SE556677889901", STREET: "Hamngatan 1",
  CITY: "Göteborg", ZIPCODE: "411 14", COUNTRYREGIONID: "SE", PHONE: "+46 31 123456", EMAIL: "ap@nordisk.example", CREDITMAX: "1,250,000.00", BLOCKED: 0, DIMENSIONS: "", ...o,
});

describe("defaultFields, rowKey, rowTitle", () => {
  it("maps list fields, takes the rest over, leaves empty what has no column", () => {
    const f = defaultFields("sales_orders", AX.sales_orders ?? {});
    expect(f.find((x) => x.field === "currency")).toEqual({ field: "currency", source: "CURRENCYCODE", rule: "map" });
    expect(f.find((x) => x.field === "number")).toEqual({ field: "number", source: "SALESID", rule: "as_is" });
    expect(f.find((x) => x.field === "dimensions")).toEqual({ field: "dimensions", source: null, rule: "empty" });
    expect(f.map((x) => x.field)).toEqual(OBJECT_BY_ID.sales_orders.fields.map((x) => x.id));
  });

  it("gives the same key however the old system spells spaces, numbers and dates", () => {
    const lines = defaultFields("sales_order_lines", AX.sales_order_lines ?? {});
    expect(rowKey("sales_order_lines", lines, { SALESID: " SO-000123 ", LINENUM: 1 })).toBe("SO-000123|1");
    expect(rowKey("sales_order_lines", lines, { SALESID: "SO-000123", LINENUM: "1.0000000000000000" })).toBe("SO-000123|1");
    expect(rowKey("sales_order_lines", lines, { SALESID: "SO-000123", LINENUM: "10,000.50" })).toBe("SO-000123|10000.5");
    const hist = defaultFields("ledger_history", { period: "PERIOD", account: "ACC", dimensions: "DIM", debit: "D", credit: "C" });
    expect(rowKey("ledger_history", hist, { PERIOD: "2024-03-01T00:00:00", ACC: 1930, DIM: null })).toBe("2024-03-01|1930|");
    expect(rowKey("ledger_history", hist, { PERIOD: "2024-03-01", ACC: "1930", DIM: " " })).toBe("2024-03-01|1930|");
  });

  it("finds a column whatever its capitals, and names the record", () => {
    const f = defaultFields("customers", AX.customers ?? {});
    expect(rowKey("customers", f, { accountnum: "10042" })).toBe("10042");
    expect(rowTitle("customers", f, cust())).toBe("Nordisk Stål AB");
    expect(rowTitle("customers", f, cust({ NAME: null }))).toBe("10042");
  });
});

describe("fields", () => {
  it("makes a clean AX customer ready", () => {
    const c = ctx("customers");
    const { records, used } = checkRows(rowsOf(c, [["NOR", cust()]]), c);
    expect(records[0]).toMatchObject({ old_company: "NOR", old_key: "10042", new_company: "NOR", new_key: "10042", title: "Nordisk Stål AB", state: "ready", problems: [] });
    expect(records[0].data).toMatchObject({ number: "10042", name: "Nordisk Stål AB", credit_limit: 1250000, blocked: false, dimensions: null, city: "Göteborg" });
    expect(used).toContainEqual({ list: "customer_group", old_value: "DOM", new_value: "DOM", count: 1 });
  });

  it("reads NAV vendors, with NAV's empty values", () => {
    const c = ctx("vendors", { columns: NAV_VENDOR });
    const { records } = checkRows(rowsOf(c, [["NOR", {
      No_: "V00010", Name: "Bergen Fisk AS", "Vendor Posting Group": "DOMESTIC", "Currency Code": "", "Payment Terms Code": "14 DAYS", "VAT Bus_ Posting Group": "NATIONAL",
      "VAT Registration No_": "", Address: "Bryggen 5", City: "Bergen", "Post Code": "5003", "Country_Region Code": "NO", "Phone No_": "", "E-Mail": "", Blocked: "0", Dimensions: "",
    }]]), c);
    expect(records[0].state).toBe("ready");
    expect(records[0].data).toMatchObject({ number: "V00010", currency: null, tax_number: null, blocked: false, payment_terms: "14 DAYS" });
  });

  it("reports a required field that is empty, a text that is too long, a bad number and a bad yes/no", () => {
    const c = ctx("customers");
    const { records } = checkRows(rowsOf(c, [["NOR", cust({ NAME: "   ", CITY: "x".repeat(61), CREDITMAX: "12,5", BLOCKED: "maybe" })]]), c);
    expect(records[0].state).toBe("waiting");
    expect(records[0].problems).toEqual([
      { code: "bad_number", field: "credit_limit", value: "12,5", message: 'Credit limit: "12,5" is not a number' },
      { code: "bad_number", field: "blocked", value: "maybe", message: 'Blocked: "maybe" is not yes or no' },
      { code: "missing", field: "name", message: "Name is empty. The new system needs it" },
      { code: "too_long", field: "city", value: "x".repeat(61), message: "City is 61 characters long. The new system takes 60" },
    ]);
  });

  it("says so when a required field has no old column, and accepts a fixed value instead", () => {
    const cols = { ...AX.customers, group: null };
    const c = ctx("customers", { columns: cols });
    expect(checkRows(rowsOf(c, [["NOR", cust()]]), c).records[0].problems).toEqual([
      { code: "missing", field: "group", message: "Group is empty: no old column is chosen for it. Choose a column or a fixed value on the Fields tab" },
    ]);
    c.fields = c.fields.map((f) => (f.field === "group" ? { ...f, rule: "fixed", fixed: "TRADE" } : f));
    const again = checkRows(rowsOf(c, [["NOR", cust()]]), c).records[0];
    expect(again.state).toBe("ready");
    expect(again.data?.group).toBe("TRADE");
  });

  it("turns dates into YYYY-MM-DD, empties AX and NAV empty dates, and refuses other forms", () => {
    const c = ctx("customer_invoices", { refs: new Map([[refId({ object: "customers", company: "NOR", key: "10042" }), "10042"]]) });
    const inv = (o: SourceRow): SourceRow => ({ INVOICE: "FAK-2291", ACCOUNTNUM: "10042", TRANSDATE: "2024-11-30T00:00:00.000", DUEDATE: "1900-01-01T00:00:00", TXT: "", CURRENCYCODE: "SEK", AMOUNTCUR: 1250.5, AMOUNTMST: 1250.5, DIMENSIONS: null, ...o });
    const { records } = checkRows(rowsOf(c, [["NOR", inv({})], ["NOR", inv({ INVOICE: "FAK-2292", DUEDATE: "1753-01-01 00:00:00", TRANSDATE: "2024-12-01T23:30:00Z" })],
      ["NOR", inv({ INVOICE: "FAK-2293", TRANSDATE: "30/11/2024" })], ["NOR", inv({ INVOICE: "FAK-2294", TRANSDATE: "2024-02-30" })], ["NOR", inv({ INVOICE: "FAK-2295", TRANSDATE: "1900-01-01" })]]), c);
    expect(records[0]).toMatchObject({ state: "ready", new_key: "10042|FAK-2291", data: { date: "2024-11-30", due_date: null } });
    expect(records[1].data).toMatchObject({ date: "2024-12-01", due_date: null });
    expect(records[2].problems).toEqual([{ code: "bad_date", field: "date", value: "30/11/2024", message: 'Date: "30/11/2024" is not a date' }]);
    expect(records[3].problems[0]).toMatchObject({ code: "bad_date", field: "date" });
    expect(records[4].problems).toEqual([{ code: "missing", field: "date", message: "Date is empty. The new system needs it" }]);
  });

  it("carries an added field and leaves an emptied one out", () => {
    const c = ctx("customers");
    c.fields = [...c.fields.map((f) => (f.field === "phone" ? { ...f, rule: "empty" as const } : f)), { field: "x:segment", source: "SEGMENTID", rule: "as_is", target: "CustomerSegment", label: "Segment" }];
    const rec = checkRows(rowsOf(c, [["NOR", cust({ SEGMENTID: " RETAIL " })]]), c).records[0];
    expect(rec.data).toMatchObject({ "x:segment": "RETAIL", phone: null });
  });
});

describe("values", () => {
  it("uses the user's choice, then the new system's code, then waits", () => {
    const c = ctx("customers", { user: [["payment_terms", "N30", "NET30"]], exists: [["tax_group", ["DOM-SE", "EU"]], ["country", ["SWE", "se"]], ["customer_group", ["dom"]], ["payment_terms", ["NET30"]]], included: new Set<ObjectId>(["customers"]) });
    const { records, used } = checkRows(rowsOf(c, [["NOR", cust()], ["NOR", cust({ ACCOUNTNUM: "10043", TAXGROUP: "SE25" })]]), c);
    expect(records[0].state).toBe("waiting");
    expect(records[0].problems).toEqual([{ code: "no_value", field: "tax_group", list: "tax_group", value: "SE25", message: "SE25 has no new value" }]);
    expect(records[0].data).toMatchObject({ payment_terms: "NET30", country: "se", group: "dom", currency: "SEK", tax_group: "SE25" });
    expect(used).toContainEqual({ list: "tax_group", old_value: "SE25", new_value: null, count: 2 });
    expect(used).toContainEqual({ list: "payment_terms", old_value: "N30", new_value: "NET30", count: 2 });
    expect(used).toContainEqual({ list: "country", old_value: "SE", new_value: "se", count: 2 });
  });

  it("keeps the old code when its set-up object is copied along, even if the new system does not have it yet", () => {
    const c = ctx("customers", { exists: [["customer_group", ["RETAIL"]]] });
    expect(checkRows(rowsOf(c, [["NOR", cust()]]), c).records[0]).toMatchObject({ state: "ready", data: { group: "DOM" } });
    c.included = new Set<ObjectId>(["customers"]);
    expect(checkRows(rowsOf(c, [["NOR", cust()]]), c).records[0].problems[0]).toMatchObject({ code: "no_value", field: "group", value: "DOM" });
  });

  it("waits when the set-up data that was read does not hold the code, whatever the new system lists", () => {
    for (const exists of [[], [["customer_group", ["RETAIL"]]]] as [ListId, string[]][][]) {
      const c = ctx("customers", { exists, read: new Map([["customer_group", new Set(["RETAIL"])]]) });
      const rec = checkRows(rowsOf(c, [["NOR", cust()]]), c).records[0];
      expect(rec.state).toBe("waiting");
      expect(rec.problems[0]).toMatchObject({ code: "no_value", field: "group", value: "DOM" });
    }
  });

  it("takes a code over when the set-up data holds it, in any capitals, or the user decided", () => {
    const held = ctx("customers", { read: new Map([["customer_group", new Set(["DOM"])]]) });
    expect(checkRows(rowsOf(held, [["NOR", cust({ CUSTGROUP: "Dom" })]]), held).records[0].state).toBe("ready");
    const chosen = ctx("customers", { user: [["customer_group", "DOM", "DOM"]], read: new Map([["customer_group", new Set(["RETAIL"])]]) });
    expect(checkRows(rowsOf(chosen, [["NOR", cust()]]), chosen).records[0].state).toBe("ready");
  });

  it("asks nothing of set-up data of which nothing was read, unless the new system's list is known", () => {
    const unknown = ctx("customers", { read: new Map([["customer_group", new Set<string>()]]) });
    expect(checkRows(rowsOf(unknown, [["NOR", cust()]]), unknown).records[0].state).toBe("ready");
    const known = ctx("customers", { exists: [["customer_group", ["RETAIL"]]], read: new Map([["customer_group", new Set<string>()]]) });
    expect(checkRows(rowsOf(known, [["NOR", cust()]]), known).records[0].state).toBe("waiting");
  });

  it("looks a dimension value up in what was read under its old name", () => {
    const c = ctx("ledger_balances", { user: [["dimension_name", "Department", "BusinessUnit"]], read: new Map([["dimension_value", new Set(["DEPARTMENT=010"])]]) });
    const { records } = checkRows(rowsOf(c, [["NOR", { MAINACCOUNTID: "1930", DIMENSIONS: "Department=010", DEBIT: 1, CREDIT: 0 }], ["NOR", { MAINACCOUNTID: "1940", DIMENSIONS: "Department=999", DEBIT: 1, CREDIT: 0 }]]), c);
    expect(records[0]).toMatchObject({ state: "ready", data: { dimensions: "BusinessUnit=010" } });
    expect(records[1].state).toBe("waiting");
  });

  it("does not use the value list when the rule is 'take over'", () => {
    const c = ctx("customers", { exists: [["tax_group", ["X"]]], user: [["tax_group", "SE25", "DOM-SE"]] });
    c.fields = c.fields.map((f) => (f.field === "tax_group" ? { ...f, rule: "as_is" } : f));
    expect(checkRows(rowsOf(c, [["NOR", cust()]]), c).records[0]).toMatchObject({ state: "ready", data: { tax_group: "SE25" } });
  });

  it("renames dimensions and their values, and keeps the order", () => {
    const c = ctx("ledger_balances", {
      user: [["dimension_name", "Department", "BusinessUnit"], ["dimension_value", "Department=010", "100"], ["dimension_value", "Purpose=X", "Project=P-9"], ["main_account", "1930", "1100"]],
      exists: [["dimension_value", ["CostCenter=200", "BusinessUnit=100"]], ["dimension_name", ["BusinessUnit", "CostCenter", "Project"]]],
      included: new Set<ObjectId>(["ledger_balances"]),
    });
    const { records, used } = checkRows(rowsOf(c, [
      ["NOR", { MAINACCOUNTID: "1930", DIMENSIONS: " Department=010 ; COSTCENTER=200;Purpose=X;Empty=", DEBIT: "12,500.00", CREDIT: 0 }],
      ["NOR", { MAINACCOUNTID: "1930", DIMENSIONS: "Department=020;Region=N;loose", DEBIT: 0, CREDIT: 300 }],
    ]), c);
    expect(records[0]).toMatchObject({ state: "ready", old_key: "1930|Department=010 ; COSTCENTER=200;Purpose=X;Empty=", data: { account: "1100", dimensions: "BusinessUnit=100;CostCenter=200;Project=P-9", debit: 12500, credit: 0 } });
    expect(records[1].state).toBe("waiting");
    expect(records[1].problems).toEqual([
      { code: "no_value", field: "dimensions", list: "dimension_value", value: "Department=020", message: "Department=020 has no new value" },
      { code: "no_value", field: "dimensions", list: "dimension_name", value: "Region", message: "Region has no new value" },
      { code: "no_value", field: "dimensions", value: "loose", message: 'Dimensions: "loose" is not written as Name=Value' },
    ]);
    expect(used).toContainEqual({ list: "dimension_name", old_value: "Department", new_value: "BusinessUnit", count: 2 });
    expect(used).toContainEqual({ list: "dimension_value", old_value: "Department=010", new_value: "BusinessUnit=100", count: 1 });
    expect(used).toContainEqual({ list: "dimension_value", old_value: "Department=020", new_value: null, count: 1 });
    expect(used).toContainEqual({ list: "dimension_value", old_value: "COSTCENTER=200", new_value: "CostCenter=200", count: 1 });
  });

  it("reads a D365 display value by the new system's dimension order, with an escaped delimiter inside a value", () => {
    const c = ctx("ledger_balances", { exists: [["dimension_name", ["BusinessUnit", "Customer", "Project"]]], included: new Set<ObjectId>(["ledger_balances"]) });
    c.dimOrder = { delimiter: "-", segments: ["BusinessUnit", "Department", "Customer", "Employee", "Item", "Project", "Vendor", "Worker"] };
    const { records } = checkRows(rowsOf(c, [
      ["NOR", { MAINACCOUNTID: "1930", DIMENSIONS: "--C\\-0032---P26/14--", DEBIT: 1, CREDIT: 0 }],
      ["NOR", { MAINACCOUNTID: "1940", DIMENSIONS: "-------", DEBIT: 1, CREDIT: 0 }],
      ["NOR", { MAINACCOUNTID: "1950", DIMENSIONS: "a-b-c-d-e-f-g-h-i", DEBIT: 1, CREDIT: 0 }],
    ]), c);
    expect(records[0]).toMatchObject({ state: "ready", data: { dimensions: "Customer=C-0032;Project=P26/14" } });
    expect(records[1]).toMatchObject({ state: "ready", data: { dimensions: null } });
    expect(records[2].state).toBe("waiting");
    expect(records[2].problems[0].message).toContain("has 9 parts; the new system's format has 8");
  });

  it("says what is missing when a display value has no names and the order is not known", () => {
    const c = ctx("ledger_balances", { included: new Set<ObjectId>(["ledger_balances"]) });
    const { records } = checkRows(rowsOf(c, [["NOR", { MAINACCOUNTID: "1930", DIMENSIONS: "--C\\-0032--", DEBIT: 1, CREDIT: 0 }]]), c);
    expect(records[0].state).toBe("waiting");
    expect(records[0].problems[0].message).toContain("Connect the new system so the order of its dimensions is known");
  });

  it("without the format, names each position after the dimension that holds its values in the new system", () => {
    const c = ctx("ledger_balances", {
      exists: [["dimension_name", ["A_CostCenter", "F_Customer", "E_Project", "H_Bank"]], ["dimension_value", ["F_Customer=C-0032", "F_Customer=C-0150", "E_Project=P26/14", "E_Project=P26/15", "H_Bank=SAIB-001", "A_CostCenter=1"]]],
      included: new Set<ObjectId>(["ledger_balances"]),
    });
    const { records } = checkRows(rowsOf(c, [
      ["NOR", { MAINACCOUNTID: "1930", DIMENSIONS: "--C\\-0032---P26/14--", DEBIT: 1, CREDIT: 0 }],
      ["NOR", { MAINACCOUNTID: "1940", DIMENSIONS: "-SAIB\\-001-C\\-0150---P26/15--", DEBIT: 1, CREDIT: 0 }],
      ["NOR", { MAINACCOUNTID: "1950", DIMENSIONS: "---X-----", DEBIT: 1, CREDIT: 0 }],
    ]), c);
    expect(records[0]).toMatchObject({ state: "ready", data: { dimensions: "F_Customer=C-0032;E_Project=P26/14" } });
    expect(records[1]).toMatchObject({ state: "ready", data: { dimensions: "H_Bank=SAIB-001;F_Customer=C-0150;E_Project=P26/15" } });
    expect(records[2].state).toBe("waiting");
    expect(records[2].problems[0].message).toContain("part 4");
  });

  it("splits only on delimiters that are not escaped", () => {
    expect(splitEscaped("--C\\-0032---P26/14--", "-")).toEqual(["", "", "C-0032", "", "", "P26/14", "", ""]);
    expect(splitEscaped("a\\\\-b", "-")).toEqual(["a\\", "b"]);
  });
});

describe("set-up records", () => {
  const acc = (n: string, name = "Bank") => ({ MAINACCOUNTID: n, NAME: name, TYPE: "balance_sheet", BLOCKED: 0 });

  it("gives an account the user's new number, and skips one the new system already has", () => {
    const c = ctx("main_accounts", { user: [["main_account", "1930", "1100"]], exists: [["main_account", ["1100", "3000"]]] });
    const { records } = checkRows(rowsOf(c, [["NOR", acc("1930")], ["NOR", acc("3000", "Sales")], ["NOR", acc("3010", "Sales EU")]]), c);
    expect(records.map((r) => [r.old_key, r.new_key, r.state, r.problems.length])).toEqual([["1930", "1100", "skipped", 0], ["3000", "3000", "skipped", 0], ["3010", "3010", "ready", 0]]);
  });

  it("skips the second of two accounts that end as one, in a merge and inside one company", () => {
    const c = ctx("main_accounts", { companies: [company("NOR", { mode: "change", new_code: "SCAN" }), company("SWE", { mode: "merge", new_code: "SCAN" })], user: [["main_account", "1931", "1930"]] });
    const { records } = checkRows(rowsOf(c, [["NOR", acc("1930")], ["SWE", acc("1930")], ["SWE", acc("1940")], ["NOR", acc("1931")]]), c);
    expect(records.map((r) => [r.old_company, r.old_key, r.new_company, r.new_key, r.state])).toEqual([
      ["NOR", "1930", "SCAN", "1930", "ready"], ["SWE", "1930", "SCAN", "1930", "skipped"], ["SWE", "1940", "SCAN", "1940", "ready"], ["NOR", "1931", "SCAN", "1930", "skipped"],
    ]);
    expect(records.every((r) => r.problems.length === 0)).toBe(true);
  });

  it("checking the same page again does not turn a record into its own duplicate", () => {
    const c = ctx("main_accounts");
    const page = rowsOf(c, [["NOR", acc("1930")]]);
    checkRows(page, c);
    expect(checkRows(page, c).records[0].state).toBe("ready");
  });

  it("moves a dimension value under its new name and skips it when it is there already", () => {
    const c = ctx("dimension_values", { user: [["dimension_name", "Department", "BusinessUnit"], ["dimension_value", "Department=010", "100"]], exists: [["dimension_value", ["BusinessUnit=100"]]] });
    const { records } = checkRows(rowsOf(c, [["NOR", { DIMENSION: "Department", NUM: "010", DESCRIPTION: "Sales" }], ["NOR", { DIMENSION: "Department", NUM: "020", DESCRIPTION: "Service" }]]), c);
    expect(records[0]).toMatchObject({ old_key: "Department|010", new_key: "BusinessUnit|100", state: "skipped", problems: [] });
    expect(records[1]).toMatchObject({ new_key: "BusinessUnit|020", state: "ready", data: { dimension: "BusinessUnit", value: "020", name: "Service" } });
  });
});

describe("companies, numbers and references", () => {
  const merge = [company("NOR", { mode: "change", new_code: "SCAN", new_name: "Scandinavia", key_prefix: "N-" }), company("SWE", { mode: "merge", new_code: "SCAN", key_prefix: "S-" }), company("DAT", { mode: "skip" })];

  it("skips a skipped company, and waits for a company that is not in the project", () => {
    const c = ctx("customers", { companies: merge });
    const { records, used } = checkRows(rowsOf(c, [["DAT", cust()], ["FIN", cust()]]), c);
    expect(records[0]).toMatchObject({ state: "skipped", new_company: null, new_key: null, data: null, problems: [] });
    expect(records[1]).toMatchObject({ state: "waiting", new_company: null, problems: [{ code: "no_company", field: null, message: "Company FIN is not in this project" }] });
    expect(used).toEqual([]);
  });

  it("waits when a company is merged into one nobody creates", () => {
    const c = ctx("customers", { companies: [company("SWE", { mode: "merge", new_code: "SCAN" })] });
    expect(checkRows(rowsOf(c, [["SWE", cust()]]), c).records[0].problems).toEqual([
      { code: "no_company", field: null, message: "Company SWE is merged into SCAN, but no company in this project becomes SCAN" },
    ]);
  });

  it("merges with a prefix: both customers 10042 move, each under its own number", () => {
    const c = ctx("customers", { companies: merge });
    const { records } = checkRows(rowsOf(c, [["NOR", cust()], ["SWE", cust({ NAME: "Svenska Stål AB" })]]), c);
    expect(records.map((r) => [r.new_company, r.new_key, r.state, r.data?.number])).toEqual([["SCAN", "N-10042", "ready", "N-10042"], ["SCAN", "S-10042", "ready", "S-10042"]]);
  });

  it("merges without a prefix: the second 10042 waits and names the first", () => {
    const c = ctx("customers", { companies: [company("NOR", { mode: "change", new_code: "SCAN" }), company("SWE", { mode: "merge", new_code: "SCAN" })] });
    const { records } = checkRows(rowsOf(c, [["NOR", cust()], ["SWE", cust()], ["SWE", cust({ ACCOUNTNUM: "10043" })]]), c);
    expect(records[0].state).toBe("ready");
    expect(records[1]).toMatchObject({ state: "waiting", new_company: "SCAN", new_key: "10042" });
    expect(records[1].problems).toEqual([{ code: "duplicate", field: "number", value: "10042", message: "Already used by NOR 10042. Set a number prefix for one of the companies" }]);
    expect(records[2].state).toBe("ready");
  });

  it("finds a duplicate on a later page through the shared map, also when only capitals differ", () => {
    const c = ctx("customers", { companies: [company("NOR", { mode: "change", new_code: "SCAN" }), company("SWE", { mode: "merge", new_code: "SCAN" })] });
    checkRows(rowsOf(c, [["NOR", cust({ ACCOUNTNUM: "abc-1" })]]), c);
    expect(c.taken.get("SCAN" + SEP + "ABC-1")).toBe("NOR" + SEP + "abc-1");
    expect(checkRows(rowsOf(c, [["SWE", cust({ ACCOUNTNUM: "ABC-1" })]]), c).records[0].problems[0].code).toBe("duplicate");
  });

  it("makes an invoice follow its customer's new number, per old company", () => {
    const base = { TRANSDATE: "2024-10-15", DUEDATE: "2024-11-14", TXT: "Faktura", CURRENCYCODE: "EUR", AMOUNTCUR: "1,000.00", AMOUNTMST: "11,482.35", DIMENSIONS: "" };
    const c = ctx("customer_invoices", { companies: merge });
    const rows = rowsOf(c, [["NOR", { ...base, INVOICE: "INV-1", ACCOUNTNUM: "10042" }], ["SWE", { ...base, INVOICE: "INV-1", ACCOUNTNUM: " 10042" }], ["SWE", { ...base, INVOICE: "INV-2", ACCOUNTNUM: "10099" }], ["DAT", { ...base, INVOICE: "INV-3", ACCOUNTNUM: "1" }]]);
    const refs = collectRefs(rows, c);
    expect(refs).toEqual([{ object: "customers", company: "NOR", key: "10042" }, { object: "customers", company: "SWE", key: "10042" }, { object: "customers", company: "SWE", key: "10099" }]);
    c.refs = new Map([[refId(refs[0]), "N-10042"], [refId(refs[1]), "S-10042"]]);
    const { records } = checkRows(rows, c);
    expect(records[0]).toMatchObject({ state: "ready", new_company: "SCAN", new_key: "N-10042|INV-1", data: { party: "N-10042", amount: 1000, amount_lcy: 11482.35 } });
    expect(records[1]).toMatchObject({ state: "ready", new_key: "S-10042|INV-1", data: { party: "S-10042" } });
    expect(records[2].problems).toEqual([{ code: "no_ref", field: "party", value: "10099", message: "Customer 10099 does not exist in the copy" }]);
    expect(records[3].state).toBe("skipped");
  });

  it("passes a reference through with the prefix when its object is not part of the project", () => {
    const c = ctx("sales_order_lines", { companies: merge, included: new Set<ObjectId>(["sales_orders", "sales_order_lines"]) });
    const rows = rowsOf(c, [["SWE", { SALESID: "SO-77", LINENUM: 2, ITEMID: "A-100", NAME: "Plåt 2 mm", REMAINSALESPHYSICAL: "12.5", SALESUNIT: "kg", SALESPRICE: "99.90", LINEPERCENT: 0, TAXITEMGROUP: "FULL" }]]);
    expect(collectRefs(rows, c)).toEqual([{ object: "sales_orders", company: "SWE", key: "SO-77" }]);
    c.refs = new Map([[refId({ object: "sales_orders", company: "SWE", key: "SO-77" }), "S-SO-77"]]);
    const rec = checkRows(rows, c).records[0];
    expect(rec).toMatchObject({ state: "ready", old_key: "SO-77|2", new_key: "S-SO-77|2", data: { order: "S-SO-77", item: "S-A-100", quantity: 12.5, price: 99.9, line: 2 } });
  });

  it("does not let a line slip into the other company's order when the orders clash", () => {
    const c = ctx("sales_order_lines", { companies: [company("NOR", { mode: "change", new_code: "SCAN" }), company("SWE", { mode: "merge", new_code: "SCAN" })], included: new Set<ObjectId>(["sales_orders", "sales_order_lines"]) });
    const line = (n: number): SourceRow => ({ SALESID: "SO-77", LINENUM: n, ITEMID: "A", NAME: "x", REMAINSALESPHYSICAL: 1, SALESUNIT: "pcs", SALESPRICE: 1 });
    c.refs = new Map([[refId({ object: "sales_orders", company: "NOR", key: "SO-77" }), "SO-77"], [refId({ object: "sales_orders", company: "SWE", key: "SO-77" }), "SO-77"]]);
    const { records } = checkRows(rowsOf(c, [["NOR", line(1)], ["SWE", line(1)]]), c);
    expect(records[1].problems).toEqual([{ code: "duplicate", field: "line", value: "SO-77|1", message: "Already used by NOR SO-77|1. Set a number prefix for one of the companies" }]);
  });

  it("checks the length after the prefix is added", () => {
    const c = ctx("customers", { companies: [company("NOR", { key_prefix: "NORWAY-" })] });
    const rec = checkRows(rowsOf(c, [["NOR", cust({ ACCOUNTNUM: "CUST-0000010042" })]]), c).records[0];
    expect(rec.problems).toEqual([{ code: "too_long", field: "number", value: "NORWAY-CUST-0000010042", message: "Number is 22 characters long. The new system takes 20" }]);
  });
});

describe("balances", () => {
  const bal = (acc: string, debit: Scalarish, credit: Scalarish): SourceRow => ({ MAINACCOUNTID: acc, DIMENSIONS: "", DEBIT: debit, CREDIT: credit });
  type Scalarish = string | number;

  it("never clash in a merge: the new key carries the old company", () => {
    const c = ctx("ledger_balances", { companies: [company("NOR", { mode: "change", new_code: "SCAN" }), company("SWE", { mode: "merge", new_code: "SCAN" })] });
    const { records } = checkRows(rowsOf(c, [["NOR", bal("1930", "100.10", 0)], ["SWE", bal("1930", "200.20", 0)]]), c);
    expect(records.map((r) => [r.new_company, r.new_key, r.state])).toEqual([["SCAN", "NOR:1930|", "ready"], ["SCAN", "SWE:1930|", "ready"]]);
    expect(c.taken.size).toBe(0);
  });

  it("keep the plain key when the company is not merged", () => {
    const c = ctx("ledger_balances");
    expect(checkRows(rowsOf(c, [["NOR", bal("1930", 5, 0)]]), c).records[0].new_key).toBe("1930|");
  });

  it("cannot move into a company with another currency, by change or by merge", () => {
    const changed = ctx("ledger_balances", { companies: [company("NOR", { old_currency: "NOK", mode: "change", new_code: "NOR", new_currency: "EUR" })] });
    expect(checkRows(rowsOf(changed, [["NOR", bal("1930", 5, 0)]]), changed).records[0]).toMatchObject({
      state: "waiting", problems: [{ code: "no_value", field: null, message: "Balances cannot move into a company with another currency" }],
    });
    const merged = [company("SWE", { mode: "change", new_code: "SCAN", new_currency: "SEK" }), company("NOR", { old_currency: "NOK", mode: "merge", new_code: "SCAN", new_currency: null })];
    const bank = ctx("bank_balances", { companies: merged, refs: new Map([[refId({ object: "bank_accounts", company: "NOR", key: "DNB" }), "DNB"], [refId({ object: "bank_accounts", company: "SWE", key: "SEB" }), "SEB"]]) });
    const { records } = checkRows(rowsOf(bank, [["NOR", { ACCOUNTID: "DNB", CURRENCYCODE: "NOK", AMOUNTCUR: 10, AMOUNTMST: 10 }], ["SWE", { ACCOUNTID: "SEB", CURRENCYCODE: "SEK", AMOUNTCUR: 10, AMOUNTMST: 10 }]]), bank);
    expect(records[0].problems.map((p) => p.message)).toEqual(["Balances cannot move into a company with another currency"]);
    expect(records[1].state).toBe("ready");
  });

  it("lets master data move into a company with another currency, and an unchanged company keep its own", () => {
    const c = ctx("customers", { companies: [company("NOR", { old_currency: "NOK", mode: "change", new_code: "NOR", new_currency: "EUR" })] });
    expect(checkRows(rowsOf(c, [["NOR", cust()]]), c).records[0].state).toBe("ready");
    const asIs = ctx("ledger_balances", { companies: [company("NOR", { old_currency: "NOK", mode: "as_is", new_currency: null })] });
    expect(checkRows(rowsOf(asIs, [["NOR", bal("1930", 5, 0)]]), asIs).records[0].state).toBe("ready");
  });

  it("reports an amount that is not a number instead of loading a wrong one", () => {
    const c = ctx("ledger_balances");
    const { records } = checkRows(rowsOf(c, [["NOR", bal("1930", "1.234,50", 0)], ["NOR", bal("1940", "", 0)], ["NOR", bal("1950", "-0.00", "(100)")]]), c);
    expect(records[0].problems).toEqual([{ code: "bad_number", field: "debit", value: "1.234,50", message: 'Debit: "1.234,50" is not a number' }]);
    expect(records[1].problems).toEqual([{ code: "missing", field: "debit", message: "Debit is empty. The new system needs it" }]);
    expect(records[2].problems.map((p) => p.field)).toEqual(["credit"]);
    expect(Object.is(records[2].data?.debit, 0)).toBe(true);
  });
});

describe("a record that is already in the new system", () => {
  it("is skipped when its new company and key are in existingKeys, and loaded as usual otherwise", () => {
    const c = ctx("customers", { existingKeys: new Map([["customers", new Set([`NOR${SEP}10042`])]]), included: new Set<ObjectId>(["customers"]) });
    const out = checkRows(rowsOf(c, [["NOR", cust()], ["NOR", cust({ ACCOUNTNUM: "10043" })], ["SWE", cust()]]), c).records;
    expect(out.map((r) => r.state)).toEqual(["skipped", "ready", "ready"]);
    expect(out[0].problems).toEqual([]);
  });
  it("knows nothing about an object that is not in existingKeys", () => {
    const c = ctx("customers", { existingKeys: new Map([["vendors", new Set([`NOR${SEP}10042`])]]), included: new Set<ObjectId>(["customers"]) });
    expect(checkRows(rowsOf(c, [["NOR", cust()]]), c).records[0].state).toBe("ready");
  });
});
