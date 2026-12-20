import { describe, expect, it } from "vitest";
import { OBJECT_IDS, OnlineError, type Canonical, type FieldRule, type LoadRecord, type ObjectId, type OnlineClient } from "../../contract";
import { OBJECTS } from "../../model/objects";
import { defaultDisplay, ledgerDisplay, parseDims, parseFormat, RecordError } from "./dims";
import { decodeTicket, hits, journalNumbers, messagesOf, projectName } from "./dmf";
import { lineNo, SPECS, type Ctx } from "./entities";
import { manifestXml, packageHeaderXml, parseErrorFile, toCsv, toXml } from "./files";
import { foTarget } from "./index";
import * as read from "./read";
import { buildZip, crc32, readZip } from "./zip";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array): string => new TextDecoder().decode(b);

// ---- a made-up Finance & Operations ------------------------------------------------------------------------------------------------------

type Fake = OnlineClient & { calls: { name: string; body: Record<string, unknown> }[]; uploads: { url: string; bytes: Uint8Array; headers?: Record<string, string> }[]; posts: { path: string; body: unknown }[] };
type FakeOptions = {
  sets?: Record<string, Record<string, unknown>[]>;
  /** One status per poll; the last one stays. */
  statuses?: string[];
  files?: Record<string, string>;
  /** entity -> answers of GetImportTargetErrorKeysFileUrl, one per call. */
  keysUrl?: Record<string, string[]>;
  stagingUrl?: Record<string, string>;
  executionErrors?: unknown;
  importError?: OnlineError;
};

const DEFAULT_SETS: Record<string, Record<string, unknown>[]> = {
  LegalEntities: [{ LegalEntityId: "USMF", Name: "Contoso US" }, { LegalEntityId: "DEMF", Name: "Contoso DE" }],
  Ledgers: [{ LegalEntityId: "USMF", ChartOfAccounts: "Shared", AccountingCurrency: "USD" }],
  DimensionIntegrationFormats: [
    { DimensionFormatName: "Ledger", DimensionFormatType: "DataEntityLedgerDimensionFormat", IsActive: "Yes", FinancialDimensionFormat: "MainAccount-Department-CostCenter" },
    { DimensionFormatName: "Default", DimensionFormatType: "DataEntityDefaultDimensionFormat", IsActive: "Yes", FinancialDimensionFormat: "Department-CostCenter" },
    { DimensionFormatName: "Old", DimensionFormatType: "DataEntityDefaultDimensionFormat", IsActive: "No", FinancialDimensionFormat: "CostCenter" },
  ],
  JournalNames: [{ dataAreaId: "usmf", Name: "GenJrn", Type: "Daily", OffsetAccountType: "Ledger", OffsetAccountDisplayValue: "999999--" }],
  InventoryMovementJournalNames: [{ dataAreaId: "usmf", JournalNameId: "IMov", DefaultOffsetMainAccountIdDisplayValue: "999998--" }],
  Warehouses: [{ dataAreaId: "usmf", WarehouseId: "11", WarehouseName: "Main", OperationalSiteId: "1" }],
  OperationalSites: [{ dataAreaId: "usmf", SiteId: "1" }],
};

function fake(o: FakeOptions = {}): Fake {
  const sets = { ...DEFAULT_SETS, ...o.sets };
  const statuses = [...(o.statuses ?? ["Succeeded"])];
  const keysUrl = Object.fromEntries(Object.entries(o.keysUrl ?? {}).map(([k, v]) => [k, [...v]]));
  const client: Fake = {
    product: "fo", base: "https://x.operations.dynamics.com", calls: [], uploads: [], posts: [],
    async get<T>(path: string): Promise<T> {
      const set = /^\/data\/([A-Za-z0-9]+)/.exec(path)?.[1] ?? "";
      if (!(set in sets)) throw new OnlineError(`No such list ${set}`, 404);
      const params = new URLSearchParams(path.split("?")[1] ?? "");
      const filter = params.get("$filter") ?? "";
      let rows = sets[set];
      // Enough of $filter for the tests: "Field eq 'text'" joined by "and", with * as a wildcard.
      for (const m of filter.matchAll(/(\w+) eq '((?:[^']|'')*)'/g)) {
        const want = m[2].replace(/''/g, "'");
        const re = new RegExp("^" + want.split("*").map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
        rows = rows.filter((r) => re.test(String(r[m[1]] ?? "")));
      }
      return { value: rows } as T;
    },
    async post<T>(path: string, body?: unknown): Promise<T> {
      const name = /DataEntities\.(\w+)$/.exec(path)?.[1];
      if (!name) { client.posts.push({ path, body }); return {} as T; }
      const b = (body ?? {}) as Record<string, unknown>;
      client.calls.push({ name, body: b });
      const entity = String(b.entityName ?? "");
      const value = (): unknown => {
        switch (name) {
          case "GetAzureWriteUrl": return JSON.stringify({ BlobId: "{1}", BlobUrl: `https://acct.blob.core.windows.net/dmf/${String(b.uniqueFileName)}?sig=1` });
          case "ImportFromPackageAsync": if (o.importError) throw o.importError; return b.executionId;
          case "GetExecutionSummaryStatus": return statuses.length > 1 ? statuses.shift() : statuses[0];
          case "GetImportStagingErrorFileUrl": return o.stagingUrl?.[entity] ?? "";
          case "GenerateImportTargetErrorKeysFile": return entity in keysUrl;
          case "GetImportTargetErrorKeysFileUrl": { const q = keysUrl[entity] ?? [""]; return q.length > 1 ? q.shift() : q[0]; }
          case "GetExecutionErrors": return o.executionErrors ?? "[]";
          default: throw new OnlineError(`Unknown action ${name}`, 404);
        }
      };
      return { value: value() } as T;
    },
    async patch<T>(): Promise<T> { throw new Error("not used"); },
    async putBytes(url, bytes, opts) { expect(opts.signed).toBe(true); client.uploads.push({ url, bytes, headers: opts.headers }); },
    async getBytes(url, opts) { expect(opts.signed).toBe(true); return enc(o.files?.[url] ?? ""); },
  };
  return client;
}

const rec = (key: string, data: Canonical): LoadRecord => ({ id: `id-${key}`, key, data });
const base = { company: "USMF", tag: "RUN7", extra: [] as FieldRule[], cutover: "2026-12-31" };
const unzip = (c: Fake): Record<string, string> => Object.fromEntries(readZip(c.uploads[0].bytes).map((f) => [f.name, dec(f.data)]));

const ctx = (over: Partial<Ctx> = {}): Ctx => ({
  company: "USMF", tag: "RUN7", cutover: "2026-12-31", extra: [], chart: "Shared", currency: "USD",
  ledgerFormat: parseFormat("Ledger", "MainAccount-Department-CostCenter"), defaultFormat: parseFormat("Default", "Department-CostCenter"),
  warehouseSite: new Map([["11", "1"]]), sites: new Set(["1"]), journalName: "GenJrn", offsetAccount: "999999", stockJournalName: "IMov", stockOffsetAccount: "999998",
  journalNo: (label) => `J(${label.trim()})`, ...over,
});

/** A record with every field of the object filled, so a mapping that drops a field shows. */
function full(object: ObjectId, i = 1): LoadRecord {
  const def = OBJECTS.find((o) => o.id === object)!;
  const data: Canonical = {};
  for (const fd of def.fields) {
    data[fd.id] = fd.type === "number" ? 10 + i : fd.type === "date" ? "2026-03-01" : fd.type === "bool" ? false
      : fd.id === "dimensions" ? "Department=010;CostCenter=200" : fd.id === "warehouse" ? "11" : fd.id === "currency" ? "USD" : fd.id === "type" ? (object === "items" ? "stock" : "expense") : `${fd.id}-${i}`;
  }
  if ("debit" in data) data.credit = 0;
  return rec(def.key.map((k) => String(data[k])).join("|"), data);
}

// ---- zip -----------------------------------------------------------------------------------------------------------------------------------

describe("zip", () => {
  it("knows the CRC of a known text", () => {
    expect(crc32(enc("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });
  it("opens again, deflated and stored, with the same bytes", () => {
    const files = [{ name: "Manifest.xml", data: enc("<a>" + "x".repeat(5000) + "</a>") }, { name: "Kunden ä.csv", data: enc("A,B\r\n1,2\r\n") }, { name: "empty.txt", data: new Uint8Array() }];
    for (const store of [false, true]) {
      const zip = buildZip(files, { store });
      expect(zip[0]).toBe(0x50); expect(zip[1]).toBe(0x4b);
      const back = readZip(zip);
      expect(back.map((f) => f.name)).toEqual(files.map((f) => f.name));
      back.forEach((f, i) => expect(dec(f.data)).toBe(dec(files[i].data)));
    }
    expect(buildZip(files).length).toBeLessThan(buildZip(files, { store: true }).length);
  });
  it("notices a damaged file", () => {
    const zip = buildZip([{ name: "a.txt", data: enc("hello hello hello") }], { store: true });
    zip[35] ^= 0xff;
    expect(() => readZip(zip)).toThrow(/CRC/);
    expect(() => readZip(enc("not a zip at all, just text"))).toThrow(/Not a zip/);
  });
});

// ---- files ---------------------------------------------------------------------------------------------------------------------------------

describe("data files", () => {
  it("escapes CSV", () => {
    const csv = toCsv(["A", "B", "C", "D"], [["plain", 'say "hi"', "a,b", "line\nbreak"], [" padded ", null, true, 1234.5], ["-5", "=SUM(A1)", false, 0.0000001]]);
    expect(csv.split("\r\n")).toEqual(["A,B,C,D", 'plain,"say ""hi""","a,b","line\nbreak"', '" padded ",,Yes,1234.5', "-5,=SUM(A1),No,0.0000001", ""]);
  });
  it("escapes XML and leaves empty values out", () => {
    const xml = toXml("CUSTCUSTOMERV3ENTITY", ["CUSTOMERACCOUNT", "ORGANIZATIONNAME", "CREDITLIMIT"], [["C1", "Müller & <Söhne>\u0001", null]]);
    expect(xml).toContain("<CUSTCUSTOMERV3ENTITY>\n<CUSTOMERACCOUNT>C1</CUSTOMERACCOUNT>\n<ORGANIZATIONNAME>Müller &amp; &lt;Söhne&gt;</ORGANIZATIONNAME>\n</CUSTCUSTOMERV3ENTITY>");
    expect(xml).not.toContain("CREDITLIMIT");
    expect(parseErrorFile(enc(xml))).toEqual([{ CUSTOMERACCOUNT: "C1", ORGANIZATIONNAME: "Müller & <Söhne>" }]);
  });
  it("writes the manifest and the package header", () => {
    const files = [
      { entity: "Journal header", target: "LEDGERJOURNALHEADERENTITY", columns: ["JOURNALBATCHNUMBER", "JOURNALNAME"], rows: [] },
      { entity: "Journal lines", target: "LEDGERJOURNALLINEENTITY", columns: ["JOURNALBATCHNUMBER", "LINENUMBER"], rows: [] },
    ];
    const m = manifestXml("DM-ledger_balances", files);
    expect(m).toContain("<DefinitionGroupName>DM-ledger_balances</DefinitionGroupName>");
    expect(m.match(/<DataManagementPackageEntityData>/g)).toHaveLength(2);
    expect(m).toContain("<EntityName>Journal lines</EntityName>");
    expect(m).toContain("<TargetEntity>LEDGERJOURNALLINEENTITY</TargetEntity>");
    expect(m).toContain("<InputFilePath>Journal lines.xml</InputFilePath>");
    expect(m).toContain("<SourceFormatName>XML-Element</SourceFormatName>");
    expect(m).toContain("<EntityField>LINENUMBER</EntityField>");
    expect(m).toContain("<XMLField>LINENUMBER</XMLField>");
    // The header loads before its lines.
    expect(m.indexOf("<LevelInExecutionUnit>1</LevelInExecutionUnit>")).toBeLessThan(m.indexOf("<EntityName>Journal lines</EntityName>\n<EntitySequence>2"));
    expect(manifestXml("P", files, "csv")).toContain("<SourceFormatName>CSV</SourceFormatName>");
    expect(packageHeaderXml("DM-x")).toContain("<PackageType>DefinitionGroup</PackageType>");
  });
  it("reads an error file as CSV too", () => {
    expect(parseErrorFile(enc('CustomerAccount,Name\r\nC2,"A, B"\r\n'))).toEqual([{ CUSTOMERACCOUNT: "C2", NAME: "A, B" }]);
    expect(parseErrorFile(enc(""))).toEqual([]);
  });
});

// ---- dimensions ----------------------------------------------------------------------------------------------------------------------------

describe("dimensions", () => {
  const led = parseFormat("Ledger", "MainAccount-Department-CostCenter");
  it("puts values in the order of the format", () => {
    expect(ledgerDisplay(led, "110180", parseDims("CostCenter=200;Department=010"))).toBe("110180-010-200");
    expect(ledgerDisplay(led, "110180", parseDims("costcenter=200"))).toBe("110180--200");
    expect(ledgerDisplay(led, "110180", [])).toBe("110180--");
    expect(defaultDisplay(parseFormat("D", "Department|CostCenter"), parseDims("CostCenter=2|0"))).toBe("|2\\|0");
    expect(defaultDisplay(null, [])).toBeNull();
    expect(ledgerDisplay(null, "110180", [])).toBe("110180");
  });
  it("refuses a dimension the format does not have", () => {
    expect(() => ledgerDisplay(led, "1", parseDims("Project=P1"))).toThrow(RecordError);
    expect(() => ledgerDisplay(null, "1", parseDims("Department=010"))).toThrow(/no active ledger dimension format/);
  });
});

// ---- the mapping ---------------------------------------------------------------------------------------------------------------------------

describe("every object", () => {
  it("is supported and names every field or says null", () => {
    for (const def of OBJECTS) {
      expect(foTarget.supports(def.id)).toBe(true);
      const fields = SPECS[def.id].fields;
      for (const fd of def.fields) {
        expect(fd.id in fields, `${def.id}.${fd.id}`).toBe(true);
        const name = foTarget.fieldName(def.id, fd.id);
        expect(name === null || /^[A-Z][A-Za-z0-9]+$/.test(name), `${def.id}.${fd.id}`).toBe(true);
      }
      expect(Object.keys(fields).filter((k) => !def.fields.some((fd) => fd.id === k)), def.id).toEqual([]);
    }
    expect(Object.keys(SPECS).sort()).toEqual([...OBJECT_IDS].sort());
    // What Finance & Operations has no single field for.
    const none = OBJECTS.flatMap((d) => d.fields.filter((fd) => foTarget.fieldName(d.id, fd.id) === null).map((fd) => `${d.id}.${fd.id}`));
    expect(none).toEqual(["items.barcode", "items.blocked", "sales_orders.order_date"]);
    expect(foTarget.fieldName("customers", "x:Segment")).toBeNull();
  });

  it("sends every named field as a column with its value", () => {
    for (const def of OBJECTS) {
      const built = SPECS[def.id].build([full(def.id, 1), full(def.id, 2)], ctx());
      expect(built.skipped, def.id).toEqual([]);
      expect(built.files.length, def.id).toBeGreaterThan(0);
      const columns = new Set(built.files.flatMap((x) => x.columns));
      for (const fd of def.fields) {
        const name = foTarget.fieldName(def.id, fd.id);
        if (name) expect(columns.has(name.toUpperCase()), `${def.id}.${fd.id} -> ${name}`).toBe(true);
      }
      for (const file of built.files) {
        expect(file.target).toMatch(/^[A-Z0-9]+ENTITY$/);
        for (const key of file.key) expect(file.columns, `${def.id} key ${key}`).toContain(key);
        for (const row of file.rows) expect(row).toHaveLength(file.columns.length);
        expect(file.owner).toHaveLength(file.rows.length);
      }
    }
  });

  it("maps a customer", () => {
    const d = { number: "N-10042", name: "Nordwind GmbH", group: "DOM", currency: null, payment_terms: "30D", tax_group: "VAT", tax_number: "DE1", address: "Weg 1", city: "Kiel", postcode: "24103", country: "DEU", phone: "+49 1", email: "a@b.de", credit_limit: 5000, blocked: true, dimensions: "Department=010" };
    const file = SPECS.customers.build([rec("N-10042", d)], ctx()).files[0];
    const row = Object.fromEntries(file.columns.map((c, i) => [c, file.rows[0][i]]));
    expect(file.entity).toBe("Customers V3");
    expect(row).toMatchObject({ CUSTOMERACCOUNT: "N-10042", PARTYTYPE: "Organization", ORGANIZATIONNAME: "Nordwind GmbH", CUSTOMERGROUPID: "DOM", SALESCURRENCYCODE: "USD", PAYMENTTERMS: "30D", ONHOLDSTATUS: "All", CREDITLIMIT: 5000, DEFAULTDIMENSIONDISPLAYVALUE: "010-", ADDRESSCOUNTRYREGIONID: "DEU" });
  });

  it("puts an item in as product and released product, with added fields on the released product", () => {
    const extra: FieldRule[] = [{ field: "x:model", source: null, rule: "fixed", fixed: "FIFO", target: "ItemModelGroupId" }];
    const built = SPECS.items.build([rec("A1", { number: "A1", name: "A very long name for a bolt M8", type: "service", unit: "pcs", "x:model": "FIFO" })], ctx({ extra }));
    expect(built.files.map((x) => x.entity)).toEqual(["Products V2", "Released products V2"]);
    const [product, released] = built.files;
    expect(product.rows[0][product.columns.indexOf("PRODUCTTYPE")]).toBe("Service");
    expect(product.rows[0][product.columns.indexOf("PRODUCTSEARCHNAME")]).toHaveLength(20);
    expect(released.rows[0][released.columns.indexOf("ITEMMODELGROUPID")]).toBe("FIFO");
    expect(product.columns).not.toContain("ITEMMODELGROUPID");
  });

  it("makes a site only when the new system does not have it", () => {
    const built = SPECS.warehouses.build([rec("W1", { code: "W1", name: "One", site: "1" }), rec("W2", { code: "W2", name: "Two", site: null }), rec("W3", { code: "W3", name: "Three", site: null })], ctx());
    expect(built.files[0]).toMatchObject({ entity: "Sites", rows: [["MAIN", "MAIN"]], owner: [[1, 2]] });
    expect(built.files[1].rows.map((r) => r[2])).toEqual(["1", "MAIN", "MAIN"]);
  });

  it("leaves a record with a dimension the format lacks out, and says why", () => {
    const built = SPECS.vendors.build([rec("V1", { number: "V1", name: "A", group: "G", dimensions: "Project=P1" }), rec("V2", { number: "V2", name: "B", group: "G" })], ctx());
    expect(built.skipped).toEqual([{ index: 0, message: expect.stringContaining("Dimension Project") }]);
    expect(built.files[0].rows).toHaveLength(1);
    expect(built.files[0].owner).toEqual([1]);
  });
});

describe("journals", () => {
  const cols = (file: { columns: string[]; rows: unknown[][] }, r: number): Record<string, unknown> => Object.fromEntries(file.columns.map((c, i) => [c, file.rows[r][i]]));

  it("opens the ledger against the offset account, unposted, tagged", () => {
    const built = SPECS.ledger_balances.build([
      rec("1000|", { account: "1000", dimensions: null, debit: 150.5, credit: 0 }),
      rec("4000|Department=010", { account: "4000", dimensions: "Department=010", debit: 0, credit: 150.5 }),
    ], ctx());
    const [header, lines] = built.files;
    expect(header).toMatchObject({ target: "LEDGERJOURNALHEADERENTITY", rows: [["J(ledger_balances)", "GenJrn", "RUN7 ledger_balances"]], owner: [[0, 1]] });
    expect(header.columns).not.toContain("ISPOSTED");
    expect(cols(lines, 0)).toMatchObject({ JOURNALBATCHNUMBER: "J(ledger_balances)", LINENUMBER: lineNo("1000|"), TRANSDATE: "2026-12-31", ACCOUNTTYPE: "Ledger", ACCOUNTDISPLAYVALUE: "1000--", DEBITAMOUNT: 150.5, CREDITAMOUNT: null, CURRENCYCODE: "USD", OFFSETACCOUNTTYPE: "Ledger", OFFSETACCOUNTDISPLAYVALUE: "999999--" });
    expect(cols(lines, 1)).toMatchObject({ LINENUMBER: lineNo("4000|Department=010"), ACCOUNTDISPLAYVALUE: "4000-010-", DEBITAMOUNT: null, CREDITAMOUNT: 150.5 });
    // Each line has the offset as its other side, so what lands on the offset account is debit minus credit: zero for a balanced ledger.
    const net = lines.rows.reduce((s, r) => s + Number(r[lines.columns.indexOf("DEBITAMOUNT")] ?? 0) - Number(r[lines.columns.indexOf("CREDITAMOUNT")] ?? 0), 0);
    expect(net).toBe(0);
  });

  it("sends an open customer invoice with number, dates and rate", () => {
    const built = SPECS.customer_invoices.build([
      rec("N-1|INV-1", { number: "INV-1", party: "N-1", date: "2026-11-03", due_date: "2026-12-03", description: null, currency: "EUR", amount: 100, amount_lcy: 108.5, dimensions: "CostCenter=200" }),
      rec("N-1|CN-2", { number: "CN-2", party: "N-1", date: "2026-11-05", due_date: null, description: "Credit", currency: "USD", amount: -40, amount_lcy: -40, dimensions: null }),
    ], ctx());
    const lines = built.files[1];
    expect(cols(lines, 0)).toMatchObject({ ACCOUNTTYPE: "Cust", ACCOUNTDISPLAYVALUE: "N-1", DEBITAMOUNT: 100, CREDITAMOUNT: null, CURRENCYCODE: "EUR", EXCHRATE: 108.5, INVOICE: "INV-1", DOCUMENTDATE: "2026-11-03", DUEDATE: "2026-12-03", TRANSDATE: "2026-12-31", TEXT: "Open invoice INV-1", DEFAULTDIMENSIONDISPLAYVALUE: "-200" });
    expect(cols(lines, 1)).toMatchObject({ DEBITAMOUNT: null, CREDITAMOUNT: 40, CURRENCYCODE: "USD", EXCHRATE: null, TEXT: "Credit" });
    const vend = SPECS.vendor_invoices.build([rec("V|1", { number: "1", party: "V", date: "2026-11-03", amount: 70, amount_lcy: 70 })], ctx()).files[1];
    expect(cols(vend, 0)).toMatchObject({ ACCOUNTTYPE: "Vend", DEBITAMOUNT: null, CREDITAMOUNT: 70 });
  });

  it("makes one journal per month of history", () => {
    const built = SPECS.ledger_history.build([
      rec("a", { period: "2026-01-01", account: "1000", debit: 5, credit: 0 }), rec("b", { period: "2026-02-01", account: "1000", debit: 0, credit: 7 }), rec("c", { period: "2026-01-01", account: "4000", debit: 0, credit: 5 }),
    ], ctx());
    const [header, lines] = built.files;
    expect(header.rows).toEqual([["J(ledger_history 2026-01)", "GenJrn", "RUN7 ledger_history 2026-01"], ["J(ledger_history 2026-02)", "GenJrn", "RUN7 ledger_history 2026-02"]]);
    expect(header.owner).toEqual([[0, 2], [1]]);
    expect(lines.rows.map((r) => [r[0], r[lines.columns.indexOf("TRANSDATE")]])).toEqual([["J(ledger_history 2026-01)", "2026-01-31"], ["J(ledger_history 2026-02)", "2026-02-28"], ["J(ledger_history 2026-01)", "2026-01-31"]]);
  });

  it("sends stock as a movement journal with the site of the warehouse", () => {
    const built = SPECS.stock_on_hand.build([
      rec("A|11||", { item: "A", warehouse: "11", location: null, batch: null, quantity: 4, value: 10 }),
      rec("B|99||", { item: "B", warehouse: "99", location: null, batch: null, quantity: 1, value: 1 }),
    ], ctx());
    expect(built.skipped).toEqual([{ index: 1, message: "Warehouse 99 does not exist in the new system" }]);
    expect(built.files[0]).toMatchObject({ entity: "Inventory movement headers", rows: [["J(stock_on_hand)", "IMov", "RUN7 stock_on_hand"]], owner: ["all"] });
    expect(cols(built.files[1], 0)).toMatchObject({ JOURNALNUMBER: "J(stock_on_hand)", LINENUMBER: lineNo("A|11||"), ITEMNUMBER: "A", INVENTORYSITEID: "1", INVENTORYWAREHOUSEID: "11", INVENTORYQUANTITY: 4, UNITCOST: 2.5, COSTAMOUNT: 10, OFFSETMAINACCOUNTIDDISPLAYVALUE: "999998--", TRANSACTIONDATE: "2026-12-31" });
  });

  it("says what set-up is missing", () => {
    expect(() => SPECS.ledger_balances.build([rec("1", { account: "1", debit: 1, credit: 0 })], ctx({ offsetAccount: null }))).toThrow(/OffsetAccount/);
    expect(() => SPECS.bank_balances.build([rec("B", { bank: "B", amount: 1, amount_lcy: 1 })], ctx({ journalName: null }))).toThrow(/JournalName/);
    expect(() => SPECS.main_accounts.build([rec("1", { number: "1", name: "Cash", type: "balance_sheet" })], ctx({ chart: null }))).toThrow(/no ledger yet/);
  });
});

// ---- the adapter against the made-up system ------------------------------------------------------------------------------------------------

describe("load", () => {
  const customers = [rec("C1", { number: "C1", name: "One", group: "DOM" }), rec("C2", { number: "C2", name: "Two", group: "DOM" }), rec("C3", { number: "C3", name: "Three", group: "DOM", dimensions: "Project=1" })];

  it("uploads a package and starts the import", async () => {
    const c = fake();
    const { ticket } = await foTarget.start(c, { ...base, object: "customers", records: customers });
    expect(c.calls.map((x) => x.name)).toEqual(["GetAzureWriteUrl", "ImportFromPackageAsync"]);
    const imp = c.calls[1].body;
    expect(imp).toMatchObject({ definitionGroupId: "DM-customers", execute: true, overwrite: true, legalEntityId: "USMF", packageUrl: c.uploads[0].url });
    expect(String(imp.executionId)).toMatch(/^RUN7-customers-[A-Z0-9]{6}$/);
    expect(c.uploads[0].headers).toEqual({ "x-ms-blob-type": "BlockBlob" });
    const files = unzip(c);
    expect(Object.keys(files)).toEqual(["Manifest.xml", "PackageHeader.xml", "Customers V3.xml"]);
    expect(files["Customers V3.xml"].match(/<CUSTCUSTOMERV3ENTITY>/g)).toHaveLength(2);
    expect(files["Customers V3.xml"]).toContain("<SALESCURRENCYCODE>USD</SALESCURRENCYCODE>");
    const t = decodeTicket(ticket);
    expect(t).toMatchObject({ x: imp.executionId, p: "DM-customers", keys: ["C1", "C2", "C3"], n: [{ e: "Customers V3", m: "same" }], s: [[2, expect.stringContaining("Project")]] });
  });

  it("goes through the states of a job", async () => {
    const c = fake({ statuses: ["NotRun", "Executing", "Succeeded"] });
    const { ticket } = await foTarget.start(c, { ...base, object: "customers", records: customers });
    expect(await foTarget.poll(c, ticket)).toEqual({ status: "running", ticket });
    expect(await foTarget.poll(c, ticket)).toEqual({ status: "running", ticket });
    // The record left out before sending comes back as an error; the others are loaded.
    expect(await foTarget.poll(c, ticket)).toEqual({ status: "done", errors: [{ key: "C3", message: expect.stringContaining("Dimension Project") }] });
    expect(await foTarget.poll(fake({ statuses: ["Canceled"] }), ticket)).toMatchObject({ status: "failed" });
    expect(await foTarget.poll(fake({ statuses: ["Bogus"] }), ticket)).toMatchObject({ status: "failed", message: expect.stringContaining("Bogus") });
    await expect(foTarget.poll(c, "nonsense")).rejects.toThrow(OnlineError);
  });

  it("names the import project when the job never starts", async () => {
    const c = fake({ statuses: ["Unknown"] });
    const { ticket } = await foTarget.start(c, { ...base, object: "customers", records: customers });
    const old = JSON.stringify({ ...decodeTicket(ticket), t: Date.now() - 21 * 60 * 1000 });
    const res = await foTarget.poll(c, old);
    expect(res).toMatchObject({ status: "failed", message: expect.stringContaining('"DM-customers" with the entity Customers V3') });
  });

  it("names the import project when the import is refused for it", async () => {
    const c = fake({ importError: new OnlineError("Definition group DM-warehouses does not exist", 400) });
    await expect(foTarget.start(c, { ...base, object: "warehouses", records: [rec("W9", { code: "W9", name: "Nine", site: "9" })] }))
      .rejects.toThrow(/named "DM-warehouses" with the entities Sites, Warehouses/);
    const busy = fake({ importError: new OnlineError("Too many requests", 429, true) });
    await expect(foTarget.start(busy, { ...base, object: "customers", records: customers })).rejects.toMatchObject({ retryable: true, message: "Too many requests" });
  });

  it("leads refused records back by their key", async () => {
    const c = fake({
      statuses: ["PartiallySucceeded"], keysUrl: { "Customers V3": ["", "https://acct.blob.core.windows.net/dmf/keys.xml?sig=2"] },
      files: { "https://acct.blob.core.windows.net/dmf/keys.xml?sig=2": "<Document><CUSTCUSTOMERV3ENTITY><CUSTOMERACCOUNT>C2</CUSTOMERACCOUNT></CUSTCUSTOMERV3ENTITY></Document>" },
      executionErrors: JSON.stringify([{ ErrorMessage: "Customer group DOM does not exist for C2." }, { ErrorMessage: "Something general" }]),
    });
    const { ticket } = await foTarget.start(c, { ...base, object: "customers", records: customers.slice(0, 2) });
    // The key file is still being made: ask again.
    const first = await foTarget.poll(c, ticket);
    expect(first.status).toBe("running");
    const second = await foTarget.poll(c, first.status === "running" ? first.ticket : "");
    expect(second).toEqual({ status: "done", errors: [{ key: "C2", message: "Customer group DOM does not exist for C2." }] });
    expect(c.calls.filter((x) => x.name === "GenerateImportTargetErrorKeysFile")[0].body).toMatchObject({ entityName: "Customers V3" });
  });

  it("leads journal lines back by line number and a refused header to every record", async () => {
    const records = [rec("1000|", { account: "1000", debit: 5, credit: 0 }), rec("2000|", { account: "2000", debit: 0, credit: 3 }), rec("3000|", { account: "3000", debit: 0, credit: 2 })];
    const url = "https://acct.blob.core.windows.net/dmf/staging.csv?sig=3";
    const c = fake({ statuses: ["PartiallySucceeded"], stagingUrl: { "Journal lines": url }, files: { [url]: `JOURNALBATCHNUMBER,LINENUMBER,ACCOUNTDISPLAYVALUE\r\nM1,${lineNo("2000|")}.000000,2000--\r\n` } });
    const { ticket } = await foTarget.start(c, { ...base, object: "ledger_balances", records });
    expect(decodeTicket(ticket).n.map((e) => e.m)).toEqual(["map", "line"]);
    expect(Object.keys(unzip(c))).toEqual(["Manifest.xml", "PackageHeader.xml", "Journal header.xml", "Journal lines.xml"]);
    expect(await foTarget.poll(c, ticket)).toEqual({ status: "done", errors: [{ key: "2000|", message: expect.stringContaining("Data management") }] });

    const head = "https://acct.blob.core.windows.net/dmf/head.xml?sig=4";
    const c2 = fake({ statuses: ["PartiallySucceeded"], keysUrl: { "Journal header": [head] }, files: { [head]: `<Document><X><JOURNALBATCHNUMBER>${decodeTicket(ticket).n[0].map ? Object.keys(decodeTicket(ticket).n[0].map ?? {})[0] : ""}</JOURNALBATCHNUMBER></X></Document>` } });
    const res = await foTarget.poll(c2, ticket);
    expect(res.status === "done" && res.errors.map((e) => e.key)).toEqual(["1000|", "2000|", "3000|"]);
  });

  it("counts every record as failed when the job failed or cannot say which", async () => {
    const c = fake({ statuses: ["Failed"], executionErrors: ["The file could not be read"] });
    const { ticket } = await foTarget.start(c, { ...base, object: "customers", records: customers.slice(0, 2) });
    expect(await foTarget.poll(c, ticket)).toEqual({ status: "done", errors: [{ key: "C1", message: "The file could not be read" }, { key: "C2", message: "The file could not be read" }] });
    const vague = fake({ statuses: ["PartiallySucceeded"] });
    const res = await foTarget.poll(vague, ticket);
    expect(res.status === "done" && res.errors).toHaveLength(2);
  });

  it("sends nothing when every record was left out", async () => {
    const c = fake();
    const { ticket } = await foTarget.start(c, { ...base, object: "vendors", records: [rec("V1", { number: "V1", name: "A", group: "G", dimensions: "Project=1" })] });
    expect(c.calls).toEqual([]);
    expect(await foTarget.poll(c, ticket)).toEqual({ status: "done", errors: [{ key: "V1", message: expect.stringContaining("Project") }] });
  });

  it("takes journal name and offset account from added fields", async () => {
    const extra: FieldRule[] = [
      { field: "x:jn", source: null, rule: "fixed", fixed: "OPEN", target: "JournalName" }, { field: "x:off", source: null, rule: "fixed", fixed: "888888", target: "OffsetAccount" },
      { field: "x:doc", source: "DOCNUM", rule: "as_is", target: "Document" },
    ];
    const c = fake({ sets: { JournalNames: [] } });
    await foTarget.start(c, { ...base, extra, object: "bank_balances", records: [rec("B1", { bank: "B1", currency: "USD", amount: -20, amount_lcy: -20, "x:doc": "D-1" })] });
    const files = unzip(c);
    expect(files["Journal header.xml"]).toContain("<JOURNALNAME>OPEN</JOURNALNAME>");
    expect(files["Journal header.xml"]).toContain("<DESCRIPTION>RUN7 bank_balances</DESCRIPTION>");
    expect(files["Journal lines.xml"]).toContain("<OFFSETACCOUNTDISPLAYVALUE>888888--</OFFSETACCOUNTDISPLAYVALUE>");
    expect(files["Journal lines.xml"]).toContain("<ACCOUNTTYPE>Bank</ACCOUNTTYPE>");
    expect(files["Journal lines.xml"]).toContain("<CREDITAMOUNT>20</CREDITAMOUNT>");
    expect(files["Journal lines.xml"]).toContain("<DOCUMENT>D-1</DOCUMENT>");
    expect(files["Journal lines.xml"]).not.toContain("JOURNALNAME");
    await expect(foTarget.start(fake({ sets: { JournalNames: [] } }), { ...base, object: "bank_balances", records: [rec("B1", { bank: "B1", amount: 1, amount_lcy: 1 })] })).rejects.toMatchObject({ status: 400, retryable: false });
  });

  it("finds the chart of accounts of the company", async () => {
    const c = fake();
    await foTarget.start(c, { ...base, object: "main_accounts", records: [rec("1000", { number: "1000", name: "Cash", type: "balance_sheet", blocked: false })] });
    const xml = unzip(c)["Main account.xml"];
    expect(xml).toContain("<CHARTOFACCOUNTS>Shared</CHARTOFACCOUNTS>");
    expect(xml).toContain("<MAINACCOUNTTYPE>BalanceSheet</MAINACCOUNTTYPE>");
    await expect(foTarget.start(c, { ...base, company: "DEMF", object: "main_accounts", records: [rec("1000", { number: "1000", name: "Cash", type: "total" })] })).rejects.toThrow(/DEMF has no ledger yet/);
  });
});

describe("reading", () => {
  it("tests the connection and lists companies", async () => {
    expect(await foTarget.test(fake())).toEqual({ ok: true, companies: [{ code: "USMF", name: "Contoso US", currency: "USD" }, { code: "DEMF", name: "Contoso DE", currency: null }] });
    const down = fake();
    down.get = async () => { throw new OnlineError("Forbidden", 403); };
    expect(await foTarget.test(down)).toEqual({ ok: false, message: "Forbidden" });
  });

  it("does not let a slow ledger read hold the test, and says when the company list itself is slow", async () => {
    const slowLedger = fake();
    const get = slowLedger.get.bind(slowLedger);
    slowLedger.get = (async (path: string) => (path.includes("/Ledgers") ? new Promise(() => undefined) : get(path))) as typeof slowLedger.get;
    const list = await read.companies(slowLedger, 20);
    expect(list.map((c) => [c.code, c.currency])).toEqual([["USMF", null], ["DEMF", null]]);
    const asleep = fake();
    asleep.get = async () => { throw new OnlineError("The system did not answer within 60 seconds.", 0, true); };
    const r = await foTarget.test(asleep);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/press Test again/);
  });

  it("creates a company only when it is missing", async () => {
    const c = fake();
    const company = { old_code: "NOR", old_name: "Nord", old_currency: "EUR", mode: "change" as const, new_code: "usmf", new_name: "Contoso US", new_currency: "USD", key_prefix: "", restart_numbers: false };
    expect(await foTarget.ensureCompany(c, company)).toEqual({ created: false });
    expect(await foTarget.ensureCompany(c, { ...company, new_code: "NEW1", new_name: "New one" })).toEqual({ created: true });
    expect(c.posts).toEqual([{ path: "/data/LegalEntities", body: { LegalEntityId: "NEW1", Name: "New one" } }]);
  });

  it("lists the codes of the new system", async () => {
    const c = fake({ sets: {
      CustomerGroups: [{ dataAreaId: "usmf", CustomerGroupId: "DOM", Description: "Domestic" }, { dataAreaId: "demf", CustomerGroupId: "EXP", Description: "Export" }],
      MainAccounts: [{ MainAccountId: "1000", Name: "Cash", ChartOfAccounts: "Shared" }, { MainAccountId: "9", Name: "Other", ChartOfAccounts: "Else" }],
      FinancialDimensionValues: [{ FinancialDimension: "Department", DimensionValue: "010", Description: "Sales" }],
      DimensionAttributes: [{ DimensionName: "Department" }, { DimensionName: "Department" }],
    } });
    expect(await foTarget.listValues(c, "customer_group", "usmf")).toEqual([{ value: "DOM", label: "Domestic" }]);
    expect(await foTarget.listValues(c, "main_account", "USMF")).toEqual([{ value: "1000", label: "Cash" }]);
    expect(await foTarget.listValues(c, "dimension_value", null)).toEqual([{ value: "Department=010", label: "Sales" }]);
    expect(await foTarget.listValues(c, "dimension_name", null)).toEqual([{ value: "Department", label: "" }]);
    // A list the new system does not give is empty, not an error.
    expect(await foTarget.listValues(c, "tax_group", "usmf")).toEqual([]);
    const busy = fake();
    busy.get = async () => { throw new OnlineError("Busy", 503, true); };
    await expect(foTarget.listValues(busy, "currency", null)).rejects.toThrow("Busy");
  });

  it("reads the totals of one run back by its tag", async () => {
    const c = fake({ sets: {
      LedgerJournalHeaders: [
        { dataAreaId: "usmf", JournalBatchNumber: "M1", Description: "RUN7 ledger_balances" }, { dataAreaId: "usmf", JournalBatchNumber: "M2", Description: "RUN7 customer_invoices" },
        { dataAreaId: "usmf", JournalBatchNumber: "M3", Description: "RUN7 vendor_invoices" }, { dataAreaId: "usmf", JournalBatchNumber: "M4", Description: "RUN7 bank_balances" },
        { dataAreaId: "usmf", JournalBatchNumber: "M5", Description: "RUN7 ledger_history 2026-01" },
        // Another run, another run whose tag only starts the same, another company.
        { dataAreaId: "usmf", JournalBatchNumber: "M6", Description: "RUN6 ledger_balances" }, { dataAreaId: "usmf", JournalBatchNumber: "M7", Description: "RUN70 ledger_balances" },
        { dataAreaId: "demf", JournalBatchNumber: "M8", Description: "RUN7 ledger_balances" },
      ],
      LedgerJournalLines: [
        { dataAreaId: "usmf", JournalBatchNumber: "M1", AccountType: "Ledger", DebitAmount: 150.5, CreditAmount: 0, ExchRate: 100 },
        { dataAreaId: "usmf", JournalBatchNumber: "M1", AccountType: "Ledger", DebitAmount: 0, CreditAmount: 150.5, ExchRate: 100 },
        { dataAreaId: "usmf", JournalBatchNumber: "M2", AccountType: "Cust", DebitAmount: 100, CreditAmount: 0, ExchRate: 108.5 },
        { dataAreaId: "usmf", JournalBatchNumber: "M2", AccountType: "Cust", DebitAmount: 0, CreditAmount: 40, ExchRate: 0 },
        { dataAreaId: "usmf", JournalBatchNumber: "M3", AccountType: "Vend", DebitAmount: 0, CreditAmount: 70, ExchRate: 100 },
        { dataAreaId: "usmf", JournalBatchNumber: "M4", AccountType: "Bank", DebitAmount: 0, CreditAmount: 20, ExchRate: 100 },
        { dataAreaId: "usmf", JournalBatchNumber: "M5", AccountType: "Ledger", DebitAmount: 999, CreditAmount: 0, ExchRate: 100 },
        { dataAreaId: "usmf", JournalBatchNumber: "M6", AccountType: "Ledger", DebitAmount: 1, CreditAmount: 0, ExchRate: 100 },
        { dataAreaId: "usmf", JournalBatchNumber: "M7", AccountType: "Ledger", DebitAmount: 2, CreditAmount: 0, ExchRate: 100 },
        { dataAreaId: "demf", JournalBatchNumber: "M8", AccountType: "Ledger", DebitAmount: 4, CreditAmount: 0, ExchRate: 100 },
      ],
      InventoryMovementJournalHeaders: [{ dataAreaId: "usmf", JournalNumber: "S1", Description: "RUN7 stock_on_hand" }, { dataAreaId: "usmf", JournalNumber: "S2", Description: "RUN6 stock_on_hand" }],
      InventoryMovementJournalEntriesV3: [{ dataAreaId: "usmf", JournalNumber: "S1", CostAmount: 10 }, { dataAreaId: "usmf", JournalNumber: "S1", CostAmount: 2.25 }, { dataAreaId: "usmf", JournalNumber: "S2", CostAmount: 500 }],
    } });
    expect(await foTarget.totals(c, "usmf", "RUN7")).toEqual({ debit: 150.5, credit: 150.5, customers: 68.5, vendors: 70, bank: -20, stock: 12.25 });
    // What cannot be read is left out.
    expect(await foTarget.totals(fake(), "usmf", "RUN7")).toEqual({});
  });
});

describe("helpers", () => {
  it("takes every text of an error answer as a message", () => {
    expect(messagesOf('[{"ErrorMessage":"A went wrong"},{"x":["B went wrong"]}]')).toEqual(["A went wrong", "B went wrong"]);
    expect(messagesOf(null)).toEqual([]);
  });
  it("matches error rows without our column names by a cell", () => {
    expect(hits({ e: "Customers V3", k: ["CUSTOMERACCOUNT"], m: "same" }, [{ ACCOUNT: "C2" }], ["C1", "C2"])).toEqual([1]);
    expect(hits({ e: "Customers V3", k: ["CUSTOMERACCOUNT"], m: "same" }, [{ ACCOUNT: "ZZ" }], ["C1", "C2"])).toBeNull();
    expect(hits({ e: "X", k: ["A"], m: "same" }, [], ["C1"])).toEqual([]);
    expect(projectName("items")).toBe("DM-items");
  });
  it("gives the same journal and line for the same record of the same run", () => {
    const a = journalNumbers("RUN7", "usmf");
    expect(a("ledger_balances ")).toMatch(/^M[0-9A-V]{9}$/);
    expect(a("ledger_balances ")).toBe(journalNumbers("RUN7", "USMF")("ledger_balances "));
    expect(new Set([a("ledger_balances "), a("ledger_history 2026-01"), journalNumbers("RUN8", "usmf")("ledger_balances "), journalNumbers("RUN7", "demf")("ledger_balances ")]).size).toBe(4);
    expect(lineNo("N-10042|INV-1")).toBe(lineNo("N-10042|INV-1"));
    expect(lineNo("NOR:1000|")).not.toBe(lineNo("1000|"));
    expect(Number.isSafeInteger(lineNo("x")) && lineNo("x") > 0).toBe(true);
  });
});
