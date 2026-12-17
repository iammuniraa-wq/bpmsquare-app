import { describe, expect, it } from "vitest";
import { gunzipSync } from "node:zlib";
import { OnlineError, type CompanyMap, type FieldRule, type LoadRecord, type OnlineClient } from "../../contract";
import { OBJECTS } from "../../model/objects";
import { batchName, lineBase, plan, type Ctx } from "./build";
import { createBcTarget, decodeTicket } from "./index";
import { decimalText, elementName, packageXml, rapidstartFile, readFile, unpackFile } from "./rapidstart";
import { T } from "./tables";

// No live Business Central is used anywhere: the client below answers from a small script.

type Call = { method: string; path: string; body?: unknown; bytes?: Uint8Array; headers?: Record<string, string> };
type Route = [RegExp, (c: Call, m: RegExpExecArray) => unknown];
type BatchRequest = { method: string; id: string; url: string; headers: Record<string, string>; body?: Record<string, unknown> };

function fake(routes: Route[]): OnlineClient & { calls: Call[] } {
  const calls: Call[] = [];
  const run = (c: Call): unknown => {
    c.path = decodeURIComponent(c.path);
    calls.push(c);
    for (const [re, fn] of routes) { const m = re.exec(`${c.method} ${c.path}`); if (m) return fn(c, m); }
    throw new OnlineError(`not scripted: ${c.method} ${c.path}`, 404);
  };
  return {
    calls, product: "bc", base: "https://api.businesscentral.dynamics.com/v2.0/test",
    get: async <T>(path: string) => run({ method: "GET", path }) as T,
    post: async <T>(path: string, body?: unknown, headers?: Record<string, string>) => run({ method: "POST", path, body, headers }) as T,
    patch: async <T>(path: string, body: unknown, headers?: Record<string, string>) => run({ method: "PATCH", path, body, headers }) as T,
    putBytes: async (url, bytes, o) => { run({ method: o.method ?? "PUT", path: url, bytes, headers: { "content-type": o.contentType, ...o.headers } }); },
    getBytes: async () => new Uint8Array(),
  };
}

const COMPANY: Route = [/^GET \/api\/v2\.0\/companies$/, () => ({ value: [{ id: "c1", name: "NOR", displayName: "Nordic Trading" }] })];
const SETUP: Route = [/^GET .*\/generalLedgerSetup/, () => ({ value: [{ localCurrencyCode: "EUR" }] })];
/** A package that goes through the given states, one per question. */
function packageRoutes(states: Record<string, unknown>[]): Route[] {
  let asked = 0;
  return [
    [/^POST .*\/configurationPackages$/, () => ({ id: "p1" })],
    [/^PATCH .*\/configurationPackages\(p1\)\/file\('([A-Z0-9]+)'\)\/content$/, () => undefined],
    [/^POST .*\/configurationPackages\(p1\)\/Microsoft\.NAV\.(import|apply)$/, () => undefined],
    [/^GET .*\/configurationPackages\(p1\)$/, () => ({ id: "p1", ...states[Math.min(asked++, states.length - 1)] })],
  ];
}
const rec = (key: string, data: LoadRecord["data"]): LoadRecord => ({ id: `id-${key}`, key, data });
const NOW = new Date("2026-12-16T22:00:00Z");
const target = createBcTarget({ now: () => NOW, random: () => 0.5 });
const start = (client: OnlineClient, object: Parameters<typeof target.start>[1]["object"], records: LoadRecord[], extra: FieldRule[] = []) =>
  target.start(client, { object, company: "NOR", records, tag: "R7", extra, cutover: "2026-12-31" });
const ctx = (over: Partial<Ctx> = {}): Ctx => ({ tag: "R7", cutover: "2026-12-31", extra: [], lcy: "EUR", lineBase: 500, offset: "OPENING", template: "GENERAL", dimensions: new Set(), offsetExists: false, ...over });

describe("element names, as codeunit 8614 GetElementName makes them", () => {
  it.each([
    ["G/L Account", "GLAccount"], ["No.", "No"], ["Amount (LCY)", "AmountLCY"], ["Bal. Account No.", "BalAccountNo"], ["E-Mail", "E_Mail"], ["Line Discount %", "LineDiscount"],
    ["Gen. Journal Line", "GenJournalLine"], ["Income/Balance", "IncomeBalance"], ["1099 Code", "_1099Code"], ["Sell-to Customer No.", "Sell_toCustomerNo"], ["Customer's Ref?", "CustomersRef"],
  ])("%s -> %s", (name, element) => expect(elementName(name)).toBe(element));
});

describe("the .rapidstart file", () => {
  const made = plan("customer_invoices", [
    rec("N-10042|INV-1", { number: "INV-1", party: "N-10042", date: "2026-11-03", due_date: "2026-12-03", description: "Müller & Sons <test>", currency: "USD", amount: 1234.5, amount_lcy: 1100.07, dimensions: "DEPT=010" }),
    rec("N-10042|CR-2", { number: "CR-2", party: "N-10042", date: "2026-11-20", due_date: null, description: null, currency: "EUR", amount: -50, amount_lcy: -50, dimensions: null }),
  ], ctx());
  const file = rapidstartFile({ code: "DMTEST1", name: "Migration R7 customer_invoices", data: made!.data });

  it("is GZip around a UTF-16 document with a byte order mark", () => {
    expect([file[0], file[1]]).toEqual([0x1f, 0x8b]);
    const raw = gunzipSync(Buffer.from(file));
    expect([raw[0], raw[1]]).toEqual([0xff, 0xfe]);
    expect(unpackFile(file).startsWith('<?xml version="1.0" encoding="UTF-16" standalone="yes"?><DataList ')).toBe(true);
  });
  it("reads back: package code, tables by number, keys first, every record with every field", () => {
    const back = readFile(file);
    expect(back.code).toBe("DMTEST1");
    expect(back.name).toBe("Migration R7 customer_invoices");
    expect(back.tables.map((t) => [t.id, t.element])).toEqual([[15, "GLAccount"], [81, "GenJournalLine"]]);
    const lines = back.tables[1];
    expect(lines.fields.filter((f) => f.pk).map((f) => f.element)).toEqual(["JournalTemplateName", "JournalBatchName", "LineNo"]);
    expect(lines.fields.map((f) => f.order)).toEqual(lines.fields.map((_, i) => i + 1));
    expect(lines.fields.every((f) => f.pk !== f.validate)).toBe(true);
    expect(lines.fields.at(-1)?.element).toBe("Comment");
    expect(lines.rows).toHaveLength(2);
    expect(Object.keys(lines.rows[1])).toEqual(Object.keys(lines.rows[0]));
    expect(lines.rows[0]).toMatchObject({
      JournalTemplateName: "GENERAL", JournalBatchName: "R7", LineNo: "500", AccountType: "1", AccountNo: "N-10042", PostingDate: "2026-11-03", DocumentType: "2", DocumentNo: "INV-1",
      ExternalDocumentNo: "INV-1", Description: "Müller & Sons <test>", CurrencyCode: "USD", Amount: "1234.5", AmountLCY: "1100.07", BalAccountType: "0", BalAccountNo: "OPENING",
      DueDate: "2026-12-03", Comment: "DM|C|1100.07",
    });
    // The company currency carries no code; a negative amount is a credit memo.
    expect(lines.rows[1]).toMatchObject({ LineNo: "501", DocumentType: "3", CurrencyCode: "", Amount: "-50", AmountLCY: "", DueDate: "", Comment: "DM|C|" });
    expect(back.tables[0].rows[0]).toMatchObject({ No: "OPENING", AccountType: "0", IncomeBalance: "1", DirectPosting: "1" });
  });
  it("puts the table number first in every table and leaves out a field nobody has a value for", () => {
    const xml = packageXml({ code: "X", name: "x", data: [{ table: T.customerPostingGroup, rows: [{ Code: "DOM", Description: null }, { Code: "EXP", Description: "" }] }] });
    expect(xml).toContain("<CustomerPostingGroupList><TableID>92</TableID><CustomerPostingGroup><Code PrimaryKey=\"1\" ProcessingOrder=\"1\">DOM</Code></CustomerPostingGroup>");
    expect(xml).not.toContain("Description");
  });
  it("writes decimals with a point and never with an exponent, and a date formula between < and >", () => {
    expect([decimalText(1234.5), decimalText(0.000001), decimalText(1e21 / 1e15), decimalText(-0.004), decimalText(2)]).toEqual(["1234.5", "0", "1000000", "-0.004", "2"]);
    const xml = packageXml({ code: "X", name: "x", data: [{ table: { id: 3, name: "Payment Terms", fields: [{ name: "Code", type: "code", pk: true }, { name: "Due Date Calculation", type: "dateformula" }] }, rows: [{ Code: "30D", "Due Date Calculation": "30D" }] }] });
    expect(xml).toContain("<DueDateCalculation ValidateField=\"1\" ProcessingOrder=\"2\">&lt;30D&gt;</DueDateCalculation>");
  });
  it("vendor invoices are credits, ledger lines net debit minus credit, history is one document per month", () => {
    const vendor = readFile(rapidstartFile({ code: "V", name: "v", data: plan("vendor_invoices", [rec("V1|A", { number: "A", party: "V1", date: "2026-10-01", amount: 200, amount_lcy: 200 })], ctx())!.data })).tables[1].rows[0];
    expect(vendor).toMatchObject({ AccountType: "2", Amount: "-200", DocumentType: "2", Comment: "DM|V|" });
    const history = plan("ledger_history", [rec("a", { period: "2026-02-01", account: "4000", debit: 0, credit: 75.25 }), rec("b", { period: "2026-02-01", account: "1000", debit: 75.25, credit: 0 })], ctx({ offsetExists: true }))!;
    const rows = readFile(rapidstartFile({ code: "H", name: "h", data: history.data })).tables[0].rows;
    expect(rows.map((r) => [r.JournalBatchName, r.DocumentNo, r.PostingDate, r.Amount])).toEqual([["R7-H", "H2026-02", "2026-02-28", "-75.25"], ["R7-H", "H2026-02", "2026-02-28", "75.25"]]);
    expect(rows.reduce((s, r) => s + Number(r.Amount), 0)).toBe(0);
  });
  it("stock goes into an item journal of its own batch, with quantity and value", () => {
    const stock = readFile(rapidstartFile({ code: "S", name: "s", data: plan("stock_on_hand", [rec("I1|MAIN||", { item: "I1", warehouse: "MAIN", quantity: 3, value: 10 }), rec("I2|MAIN||", { item: "I2", warehouse: "MAIN", quantity: -1, value: -4.5 })], ctx())!.data }));
    expect(stock.tables.map((t) => t.id)).toEqual([82, 233, 83]);
    expect(stock.tables[1].rows[0]).toMatchObject({ JournalTemplateName: "ITEM", Name: "R7" });
    expect(stock.tables[2].rows.map((r) => [r.ItemNo, r.EntryType, r.Quantity, r.Amount, r.LineNo, r.PostingDate])).toEqual([["I1", "2", "3", "10", "500", "2026-12-31"], ["I2", "3", "1", "4.5", "501", "2026-12-31"]]);
  });
});

describe("name limits", () => {
  it("a journal batch name has at most 10 characters and is the same for the same tag", () => {
    for (const tag of ["R7", "RUN-2026-12-16-0007", "run 12", "", "ABCDEFGHIJ", "ABCDEFGHIJK"]) {
      expect(batchName(tag).length).toBeLessThanOrEqual(10);
      expect(batchName(tag, true).length).toBeLessThanOrEqual(10);
      expect(batchName(tag)).toBe(batchName(tag));
      expect(batchName(tag)).toMatch(/^[A-Z0-9]+$/);
      expect(batchName(tag, true)).not.toBe(batchName(tag));
    }
    expect(batchName("RUN-2026-12-16-0007")).not.toBe(batchName("RUN-2026-12-16-0008"));
    expect(batchName("ABCDEFGHIJ")).toBe("ABCDEFGHIJ");
  });
  it("line numbers of one call fit a whole number of Business Central", () => {
    expect(lineBase(new Date("2099-12-31T23:59:59Z")) + 99).toBeLessThanOrEqual(2147483647);
    expect(lineBase(new Date(1000)) - lineBase(new Date(0))).toBe(100);
  });
  it("a company name of more than 30 characters is refused before anything is sent", async () => {
    const client = fake([COMPANY]);
    const company = { new_code: "A".repeat(31), new_name: "x" } as CompanyMap;
    await expect(target.ensureCompany(client, company)).rejects.toThrow(/at most 30 characters/);
    expect(client.calls).toHaveLength(0);
  });
  it("creates a missing company under its code, then gives it its name; an existing one is left alone", async () => {
    const client = fake([COMPANY, [/^POST .*\/companies\(c1\)\/automationCompanies$/, () => ({ id: "c2", name: "SWE" })], [/^PATCH .*\/automationCompanies\(c2\)$/, () => ({})]]);
    expect(await target.ensureCompany(client, { new_code: "SWE", new_name: "Sweden AB" } as CompanyMap)).toEqual({ created: true });
    expect(client.calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.body])).toEqual([["POST", { displayName: "SWE" }], ["PATCH", { displayName: "Sweden AB" }]]);
    expect(await target.ensureCompany(fake([COMPANY]), { new_code: "nor", new_name: "Nordic" } as CompanyMap)).toEqual({ created: false });
  });
});

describe("loading through the API", () => {
  const records = [
    rec("N-1", { number: "N-1", name: "Old customer", group: "DOM", currency: "EUR", payment_terms: "30D", blocked: false, dimensions: "DEPT=010;AREA=N" }),
    rec("N-2", { number: "N-2", name: "New customer", group: "EXP", currency: "USD", credit_limit: 5000, address: "1 Main Street" }),
    rec("N-3", { number: "N-3", name: "Bad customer", group: "DOM", country: "XX" }),
  ];
  const routes = (states: Record<string, unknown>[], more: Route[] = []): Route[] => [
    COMPANY, SETUP, ...more,
    [/^GET .*\/customers\?\$filter=number eq 'N-1' or number eq 'N-2' or number eq 'N-3'&\$select=id,number$/, () => ({ value: [{ id: "g1", number: "N-1" }] })],
    [/^POST \/api\/v2\.0\/\$batch$/, (c) => ({
      responses: (c.body as { requests: BatchRequest[] }).requests.map((r) => (r.body?.country === "XX"
        ? { id: r.id, status: 400, body: { error: { code: "BadRequest", message: "The field Country/Region Code of table Customer contains a value (XX) that cannot be found.  CorrelationId:  abc." } } }
        : { id: r.id, status: r.method === "POST" ? 201 : 200, body: {} })),
    })],
    ...packageRoutes(states),
  ];

  it("updates what is there, creates what is new, names the failed record, and follows with a package for the rest", async () => {
    const client = fake(routes([{ importStatus: "Scheduled", applyStatus: "No" }, { importStatus: "Completed", applyStatus: "No" }, { importStatus: "Completed", applyStatus: "InProgress" }, { importStatus: "Completed", applyStatus: "Completed", numberOfErrors: 0 }]));
    const { ticket } = await start(client, "customers", records);
    const sent = (client.calls.find((c) => c.path.endsWith("$batch"))?.body as { requests: BatchRequest[] }).requests;
    expect(sent.map((r) => [r.method, r.url, r.headers["If-Match"] ?? null])).toEqual([["PATCH", "companies(c1)/customers(g1)", "*"], ["POST", "companies(c1)/customers", null], ["POST", "companies(c1)/customers", null]]);
    // An update empties what is empty and does not send the number again; a new record leaves empty fields to Business Central.
    expect(sent[0].body).toMatchObject({ displayName: "Old customer", currencyCode: "", blocked: "_x0020_" });
    expect(sent[0].body).not.toHaveProperty("number");
    expect(sent[1].body).toEqual({ number: "N-2", displayName: "New customer", addressLine1: "1 Main Street", currencyCode: "USD", creditLimit: 5000 });

    const t = decodeTicket(ticket);
    expect(typeof ticket).toBe("string");
    expect(t).toMatchObject({ step: "import", company: "c1", name: "NOR", pkg: { id: "p1" }, keys: ["N-1", "N-2"], tables: [18], addOn: true });
    expect(t.errors).toEqual([{ key: "N-3", message: "The field Country/Region Code of table Customer contains a value (XX) that cannot be found." }]);
    expect(t.pkg?.code).toMatch(/^DM[A-Z0-9]{1,18}$/);

    const upload = client.calls.find((c) => c.method === "PATCH" && c.bytes);
    expect(upload?.path).toBe(`/api/microsoft/automation/v2.0/companies(c1)/configurationPackages(p1)/file('${t.pkg?.code}')/content`);
    expect(upload?.headers).toMatchObject({ "content-type": "application/octet-stream", "If-Match": "*" });
    const file = readFile(upload?.bytes as Uint8Array);
    expect(file.code).toBe(t.pkg?.code);
    expect(file.tables.map((x) => x.id)).toEqual([18, 352]);
    expect(file.tables[0].rows).toEqual([{ No: "N-1", CustomerPostingGroup: "DOM", PaymentTermsCode: "30D" }, { No: "N-2", CustomerPostingGroup: "EXP", PaymentTermsCode: "" }]);
    expect(file.tables[1].rows).toEqual([{ TableID: "18", No: "N-1", DimensionCode: "DEPT", DimensionValueCode: "010" }, { TableID: "18", No: "N-1", DimensionCode: "AREA", DimensionValueCode: "N" }]);

    // Polling: scheduled -> imported (we ask to apply, once) -> applying -> done.
    const first = await target.poll(client, ticket);
    expect(first).toEqual({ status: "running", ticket });
    const second = await target.poll(client, ticket);
    expect(second.status === "running" && decodeTicket(second.ticket).step).toBe("apply");
    const third = await target.poll(client, (second as { ticket: string }).ticket);
    expect(third.status).toBe("running");
    expect(await target.poll(client, (third as { ticket: string }).ticket)).toEqual({ status: "done", errors: t.errors });
    expect(client.calls.filter((c) => c.path.endsWith("Microsoft.NAV.apply"))).toHaveLength(1);
    expect(client.calls.filter((c) => c.path.endsWith("Microsoft.NAV.import"))).toHaveLength(1);
  });
  it("a file Business Central cannot read or apply fails the load with its reason", async () => {
    const a = fake(routes([{ importStatus: "Error", applyStatus: "No", importError: "The package code must match." }]));
    expect(await target.poll(a, (await start(a, "customers", records)).ticket)).toEqual({ status: "failed", message: "Business Central could not read the file: The package code must match." });
    const b = fake(routes([{ importStatus: "Completed", applyStatus: "Error", applyError: "Applying configuration package failed." }]));
    expect(await target.poll(b, (await start(b, "customers", records)).ticket)).toEqual({ status: "failed", message: "Business Central could not apply the file: Applying configuration package failed." });
  });
  it("nothing more to send: the answer is there at once", async () => {
    const client = fake([COMPANY, [/^GET .*\/unitsOfMeasure\?/, () => ({ value: [] })], [/^POST .*\$batch$/, (c) => ({ responses: (c.body as { requests: BatchRequest[] }).requests.map((r) => ({ id: r.id, status: 201, body: {} })) })]]);
    const { ticket } = await start(client, "units", [rec("PCS", { code: "PCS", name: "Pieces" })]);
    expect(await target.poll(client, ticket)).toEqual({ status: "done", errors: [] });
    expect(client.calls.some((c) => c.path.includes("configurationPackages"))).toBe(false);
  });
  it("an unreadable ticket is refused", async () => {
    await expect(target.poll(fake([]), "not a ticket")).rejects.toThrow(/ticket/);
  });
});

describe("errors of a package, matched to keys", () => {
  const groups = [rec("DOM", { code: "DOM", name: "Domestic" }), rec("EXP", { code: "EXP", name: "Export" }), rec("EU", { code: "EU", name: "EU" })];
  const done = { importStatus: "Completed", applyStatus: "Completed" };

  it("by record number, when the error list can be read", async () => {
    const client = fake([COMPANY, ...packageRoutes([{ ...done, numberOfErrors: 2 }]),
      [/^GET \/ODataV4\/Company\('NOR'\)\/ConfigPackageErrors\?\$filter=Package_Code eq '(DM[A-Z0-9]+)'$/, () => ({
        value: [{ Table_ID: 92, Record_No: 2, Field_Name: "Description", Error_Text: "Too long." }, { Table_ID: 92, Record_No: 2, Field_Name: "Code", Error_Text: "Second error of the same record." }],
      })]]);
    const { ticket } = await start(client, "customer_groups", groups);
    expect(await target.poll(client, ticket)).toEqual({ status: "done", errors: [{ key: "EXP", message: "Description: Too long." }] });
  });
  it("nothing is called loaded when Business Central reports errors and does not say for which records", async () => {
    const client = fake([COMPANY, ...packageRoutes([{ ...done, numberOfErrors: 1 }])]);
    const { ticket } = await start(client, "customer_groups", groups);
    const res = await target.poll(client, ticket);
    expect(res.status === "done" && res.errors.map((e) => e.key)).toEqual(["DOM", "EXP", "EU"]);
    expect(res.status === "done" && res.errors[0].message).toMatch(/reported 1 error\(s\).*package DM/);
  });
  it("no errors: everything is loaded", async () => {
    const client = fake([COMPANY, ...packageRoutes([{ ...done, numberOfErrors: 0 }])]);
    expect(await target.poll(client, (await start(client, "customer_groups", groups)).ticket)).toEqual({ status: "done", errors: [] });
  });

  it("journal lines are read back: a line without our comment failed, its empty shell is removed, dimensions follow", async () => {
    const base = lineBase(NOW);
    const invoices = [
      rec("N-1|INV-1", { number: "INV-1", party: "N-1", date: "2026-11-03", amount: 100, amount_lcy: 100, dimensions: "DEPT=010;AREA=N" }),
      rec("N-9|INV-2", { number: "INV-2", party: "N-9", date: "2026-11-04", amount: 40, amount_lcy: 40 }),
      rec("OLD:N-1|INV-3", { number: "INV-3", party: "N-1", date: "2026-11-05", amount: 60, amount_lcy: 60 }),
    ];
    let posted: unknown = null;
    const client = fake([COMPANY, SETUP,
      [/^GET .*\/journals\?\$filter=code eq 'R7'$/, () => ({ value: [] })],
      [/^POST .*\/companies\(c1\)\/journals$/, (c) => { posted = c.body; return { id: "j1", code: "R7", templateDisplayName: "GENERAL" }; }],
      [/^GET .*\/accounts\?\$filter=number eq 'OPENING'/, () => ({ value: [] })],
      ...packageRoutes([{ ...done, numberOfErrors: 1 }]),
      [new RegExp(`^GET .*/journals\\(j1\\)/journalLines\\?\\$filter=lineNumber ge ${base} and lineNumber le ${base + 2}&\\$select=id,lineNumber,comment$`), () => ({
        value: [{ id: "l1", lineNumber: base, comment: "DM|C|" }, { id: "l2", lineNumber: base + 1, comment: "" }],
      })],
      [/^POST .*\$batch$/, (c) => ({ responses: (c.body as { requests: BatchRequest[] }).requests.map((r) => ({ id: r.id, status: r.body?.valueCode === "N" ? 400 : 200, body: r.body?.valueCode === "N" ? { error: { message: "Dimension Value AREA N does not exist." } } : {} })) })],
    ]);
    const { ticket } = await start(client, "customer_invoices", invoices);
    expect(posted).toEqual({ code: "R7", displayName: "Migration R7" });
    expect(decodeTicket(ticket)).toMatchObject({ journal: "j1", verify: "journal", refs: [base, base + 1, base + 2], keys: ["N-1|INV-1", "N-9|INV-2", "OLD:N-1|INV-3"] });
    const res = await target.poll(client, ticket);
    const code = decodeTicket(ticket).pkg?.code;
    expect(res).toEqual({ status: "done", errors: [
      { key: "N-9|INV-2", message: `Business Central did not accept this record. The reason is in Configuration Packages, package ${code}.` },
      { key: "OLD:N-1|INV-3", message: `Business Central did not accept this record. The reason is in Configuration Packages, package ${code}.` },
      { key: "N-1|INV-1", message: "The line was taken out again because a dimension was refused: Dimension Value AREA N does not exist." },
    ] });
    const batches = client.calls.filter((c) => c.path.endsWith("$batch")).map((c) => (c.body as { requests: BatchRequest[] }).requests.map((r) => [r.method, r.url, r.body ?? null]));
    expect(batches).toEqual([
      [["DELETE", "companies(c1)/journalLines(l2)", null]],
      [["POST", "companies(c1)/journalLines(l1)/dimensionSetLines", { code: "DEPT", valueCode: "010" }], ["POST", "companies(c1)/journalLines(l1)/dimensionSetLines", { code: "AREA", valueCode: "N" }]],
      // The line with the refused dimension goes again, so sending the record later does not add it twice.
      [["DELETE", "companies(c1)/journalLines(l1)", null]],
    ]);
  });
  it("the opening account the user fixed is used, and none is created", async () => {
    const client = fake([COMPANY, SETUP, [/^GET .*\/journals\?/, () => ({ value: [{ id: "j1", code: "R7", templateDisplayName: "DAILY" }] })], ...packageRoutes([done])]);
    await start(client, "ledger_balances", [rec("1000|", { account: "1000", debit: 10, credit: 0 })], [{ field: "x:offset", source: null, rule: "fixed", fixed: "2999", target: "OffsetAccount" }]);
    const file = readFile(client.calls.find((c) => c.bytes)?.bytes as Uint8Array);
    expect(file.tables.map((t) => t.id)).toEqual([81]);
    expect(file.tables[0].rows[0]).toMatchObject({ JournalTemplateName: "DAILY", BalAccountNo: "2999", PostingDate: "2026-12-31", DocumentNo: "OPENING", Comment: "DM|L|" });
    expect(file.tables[0].fields.some((f) => f.element === "OffsetAccount")).toBe(false);
  });
  it("order lines are found again by order and line number", async () => {
    const lines = [rec("S-1|1", { order: "S-1", line: 1, item: "I1", quantity: 2, price: 9.5 }), rec("S-1|2", { order: "S-1", line: 2, item: "NOPE", quantity: 1, price: 1 })];
    const client = fake([COMPANY, ...packageRoutes([{ ...done, numberOfErrors: 1 }]),
      [/^GET .*\/salesOrders\?\$filter=number eq 'S-1'&\$select=id,number$/, () => ({ value: [{ id: "o1", number: "S-1" }] })],
      [/^POST .*\$batch$/, (c) => ({ responses: (c.body as { requests: BatchRequest[] }).requests.map((r) => ({ id: r.id, status: 200, body: { value: [{ id: "x1", sequence: 1, lineObjectNumber: "I1" }, { id: "x2", sequence: 2, lineObjectNumber: "", description: "" }] } })) })]]);
    const { ticket } = await start(client, "sales_order_lines", lines);
    const res = await target.poll(client, ticket);
    expect(res.status === "done" && res.errors.map((e) => e.key)).toEqual(["S-1|2"]);
    const row = readFile(client.calls.find((c) => c.bytes)?.bytes as Uint8Array).tables[0].rows[0];
    expect(row).toMatchObject({ DocumentType: "1", DocumentNo: "S-1", LineNo: "1", Type: "2", No: "I1", Quantity: "2", UnitPrice: "9.5" });
  });
});

describe("totals, read back by the tag of the run", () => {
  it("adds up the lines we wrote in the batch of the run, by kind, and leaves stock out", async () => {
    const client = fake([COMPANY,
      [/^GET .*\/journals\?\$filter=code eq 'R7'$/, () => ({ value: [{ id: "j1", code: "R7" }] })],
      [/^GET .*\/journals\(j1\)\/journalLines\?\$select=amount,comment$/, () => ({ value: [
        { amount: 1000, comment: "DM|L|" }, { amount: -400.1, comment: "DM|L|" }, { amount: -599.9, comment: "DM|L|" },
        { amount: 100, comment: "DM|C|" }, { amount: 1234.5, comment: "DM|C|1100.07" }, { amount: -200, comment: "DM|V|" }, { amount: 50, comment: "DM|V|" },
        { amount: 75.5, comment: "DM|B|" }, { amount: 999, comment: "typed by hand" }, { amount: 5, comment: null },
      ], "@odata.nextLink": "https://api.businesscentral.dynamics.com/v2.0/test/api/v2.0/next" })],
      [/^GET https:\/\/api\.businesscentral\.dynamics\.com\/v2\.0\/test\/api\/v2\.0\/next$/, () => ({ value: [{ amount: 10, comment: "DM|B|" }] })]]);
    expect(await target.totals(client, "NOR", "R7")).toEqual({ debit: 1000, credit: 1000, customers: 1200.07, vendors: 150, bank: 85.5 });
  });
  it("a run that loaded no journal gives zero, an unknown company is an error", async () => {
    const client = fake([COMPANY, [/^GET .*\/journals\?/, () => ({ value: [] })]]);
    expect(await target.totals(client, "NOR", "R8")).toEqual({ debit: 0, credit: 0, customers: 0, vendors: 0, bank: 0 });
    await expect(target.totals(client, "NOWHERE", "R8")).rejects.toThrow(/does not exist/);
  });
});

describe("the adapter", () => {
  it("knows every field of every object, and a list of the new system as the engine wants it", async () => {
    for (const o of OBJECTS) {
      expect(target.supports(o.id)).toBe(true);
      for (const f of o.fields) expect(["string", "object"]).toContain(typeof target.fieldName(o.id, f.id));
    }
    expect(target.fieldName("customers", "group")).toBe("Customer Posting Group");
    expect(target.fieldName("warehouses", "site")).toBeNull();
    expect(target.fieldName("customers", "x:anything")).toBeNull();
    const client = fake([COMPANY, [/^GET .*\/dimensions\?\$expand=dimensionValues$/, () => ({ value: [{ code: "DEPT", dimensionValues: [{ code: "010", displayName: "Sales" }, { code: "020" }] }] })],
      [/^GET .*\/dimensions\?\$select=code,displayName$/, () => ({ value: [{ code: "DEPT", displayName: "Department" }] })]]);
    expect(await target.listValues(client, "dimension_value", "NOR")).toEqual([{ value: "DEPT=010", label: "Sales" }, { value: "DEPT=020", label: "020" }]);
    expect(await target.listValues(client, "dimension_name", "NOR")).toEqual([{ value: "DEPT", label: "Department" }]);
    expect(await target.listValues(client, "customer_group", "NOR")).toEqual([]);
    expect(await target.listValues(client, "unit", null)).toEqual([]);
  });
  it("test lists the companies by their name", async () => {
    expect(await target.test(fake([COMPANY, SETUP]))).toEqual({ ok: true, companies: [{ code: "NOR", name: "Nordic Trading", currency: "EUR" }] });
    expect(await target.test(fake([]))).toMatchObject({ ok: false });
  });
});
