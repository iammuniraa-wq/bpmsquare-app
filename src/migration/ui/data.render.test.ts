import { describe, expect, it } from "vitest";
import { createElement as create, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import type { ObjectDetail, ObjectView, ProjectView, RecordView, RunView, TotalsView, ValueListView } from "../contract";
import { tipTextProblems } from "../host/ui";
import { DataTable, objectStatus } from "./DataTab";
import { FieldsView, ruleAfterSource } from "./FieldsTab";
import { ListSection, ValuesView, canKeep, optionFor, sortRows } from "./ValuesTab";
import { BeforeAfter, RecordsView, isChanged } from "./RecordsTab";
import { RunsView, firstFailed, newestFirst } from "./RunsTab";
import { TotalsTable, sortLines } from "./TotalsTab";
import { ObjectScreenView } from "./ObjectScreen";
import { UploadForm } from "./UploadPanel";
import { TIPS } from "./dataKit";

const el = create as unknown as (c: unknown, p: object | null, ...k: unknown[]) => ReactElement;
const html = (e: ReactElement) => renderToString(e).replace(/<!-- -->/g, "");
const noop = () => undefined;
const idle = { status: "idle", message: null } as const;

const obj = (p: Partial<ObjectView>): ObjectView => ({ id: "vendors", label: "Vendors", group: "master", included: true, total: 1126, ready: 1112, waiting: 14, loaded: 0, failed: 0, supported: true, ...p });
const objects: ObjectView[] = [
  obj({ id: "main_accounts", label: "Chart of accounts", group: "setup", total: 412, ready: 412, waiting: 0 }),
  obj({}),
  obj({ id: "items", label: "Items", total: 18940, ready: 18878, waiting: 62 }),
  obj({ id: "sales_orders", label: "Sales orders", group: "documents", included: false, total: 214, ready: 0, waiting: 0 }),
  obj({ id: "ledger_balances", label: "Ledger balances", group: "balances", total: 1238, ready: 1200, waiting: 0, failed: 38 }),
];

const list = (p: Partial<ValueListView>): ValueListView => ({
  list: "tax_group", label: "Tax group", rows: [{ old_value: "VAT15", new_value: "VAT-S", used: 800 }, { old_value: "VAT-OLD", new_value: null, used: 19 }],
  options: [{ value: "VAT-S", label: "Standard" }, { value: "VAT-Z", label: "Zero" }], ...p,
});

const rec = (p: Partial<RecordView>): RecordView => ({
  id: "r1", key: "V-00217", title: "Gulf Steel Supplies", old_company: "NOR", new_company: "ANT1", new_key: "NOR-V-00217", state: "waiting",
  problems: [{ code: "no_value", field: "tax_group", list: "tax_group", value: "VAT-OLD", message: "VAT-OLD has no new value" }],
  rows: [{ label: "Number", old: "V-00217", new: "V-00217" }, { label: "Group", old: "DOM", new: "LOCAL" }, { label: "Tax group", old: "VAT-OLD", new: null }], ...p,
});

const run = (p: Partial<RunView>): RunView => ({ id: "u1", no: 1, kind: "test", status: "done", tag: "T1", started_at: "2026-12-09T21:40:00Z", finished_at: "2026-12-09T22:18:00Z", loaded: 35262, failed: 0, message: null, ...p });

describe("Data tab", () => {
  const base = { id: "p1", busy: null, error: null, onOpen: noop, onInclude: noop, onUpload: noop };
  it("groups objects, counts them and offers a switch", () => {
    const out = html(el(DataTable, { ...base, objects, files: false }));
    for (const w of ["Set-up", "Master data", "Open documents", "Opening balances", "Vendors", "Chart of accounts"]) expect(out).toContain(w);
    expect(out).toContain("14 waiting");
    expect(out).toContain("38 not loaded");
    expect(out).toContain("Left out");
    expect(out).toContain('role="switch"');
    expect(out).not.toContain("Upload");
  });
  it("shows Upload and Template only for included objects when the project reads files", () => {
    const out = html(el(DataTable, { ...base, objects, files: true }));
    expect(out).toContain("Upload");
    expect(out).toContain("/api/migration/projects/p1/objects/vendors/template");
    expect(out.match(/>Upload</g)?.length).toBe(4);
  });
  it("says what to do when nothing is read", () => {
    expect(html(el(DataTable, { ...base, objects: [], files: false }))).toContain("Read the old system first");
  });
  it("names the status of an object", () => {
    expect(objectStatus(obj({ total: 0, ready: 0, waiting: 0 })).label).toBe("Not read");
    expect(objectStatus(obj({ waiting: 0, ready: 1126, loaded: 0 })).label).toBe("Ready");
    expect(objectStatus(obj({ waiting: 0, ready: 0, loaded: 1126 })).label).toBe("Loaded");
    expect(objectStatus(obj({ supported: false })).label).toBe("Not available");
  });
});

describe("Fields tab", () => {
  const fields: ObjectDetail["fields"] = [
    { field: "number", label: "Number", source: "ACCOUNTNUM", rule: "as_is", target_name: "VendorAccountNumber", required: true, list: null },
    { field: "tax_group", label: "Tax group", source: "TAXGROUP", rule: "map", target_name: "SalesTaxGroupCode", required: false, list: "tax_group" },
    { field: "x:Region", label: "Region", source: null, rule: "fixed", fixed: "GCC", target: "Region", target_name: "Region", required: false, list: null },
    { field: "fax", label: "Fax", source: null, rule: "empty", target_name: null, required: false, list: null },
  ];
  const props = { fields, columns: ["ACCOUNTNUM", "TAXGROUP", "NAME"], save: idle, onPatch: noop, onAdd: () => null, onRemove: noop };
  it("shows old column, what we do and new field, with required marked", () => {
    const out = html(el(FieldsView, props));
    expect(out).toContain("Old column for Number");
    expect(out).toContain("VendorAccountNumber");
    expect(out).toContain("Change the value");
    expect(out).toContain(" required");
    expect(out).toContain("Not in the new system");
    expect(out).toContain('value="GCC"');
    expect(out).toContain("Add field");
    expect(out).not.toContain(">Save<");
  });
  it("shows the small Saved", () => {
    expect(html(el(FieldsView, { ...props, save: { status: "saved", message: null } }))).toContain("Saved");
  });
  it("picks the rule that fits a chosen column", () => {
    expect(ruleAfterSource({ rule: "empty", list: "tax_group" }, "TAX")).toBe("map");
    expect(ruleAfterSource({ rule: "empty", list: null }, "NAME")).toBe("as_is");
    expect(ruleAfterSource({ rule: "map", list: "unit" }, null)).toBe("empty");
    expect(ruleAfterSource({ rule: "fixed", list: null }, null)).toBe("fixed");
  });
});

describe("Values tab", () => {
  it("puts undecided values first", () => {
    expect(sortRows(list({}).rows).map((r) => r.old_value)).toEqual(["VAT-OLD", "VAT15"]);
  });
  it("renders a list as an open section with a drop-down and Keep as it is", () => {
    const out = html(el(ListSection, { v: list({ options: [{ value: "VAT-OLD", label: "" }, { value: "VAT-S", label: "Standard" }] }), open: true, onToggle: noop, onChoose: noop }));
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain("1 needs a value");
    expect(out).toContain("Choose a value");
    expect(out).toContain("Keep VAT-OLD as it is");
    expect(out).toContain("VAT-S – Standard");
  });
  it("closes a section without its rows", () => {
    const out = html(el(ListSection, { v: list({}), open: false, onToggle: noop, onChoose: noop }));
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain("VAT-OLD");
  });
  it("uses a search box with the codes when the list is long, and a plain box when it is unknown", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ value: `C${i}`, label: `Code ${i}` }));
    const long = html(el(ListSection, { v: list({ options: many }), open: true, onToggle: noop, onChoose: noop }));
    expect(long).toContain("<datalist");
    expect(long).toContain("Search the new system");
    const unknown = html(el(ListSection, { v: list({ options: [] }), open: true, onToggle: noop, onChoose: noop }));
    expect(unknown).toContain('placeholder="New value"');
    expect(unknown).not.toContain("<datalist");
    expect(unknown).toContain("Keep VAT-OLD as it is");
  });
  it("pages many rows and offers a search among them", () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ old_value: `G${String(i).padStart(2, "0")}`, new_value: "X", used: 1 }));
    const out = html(el(ListSection, { v: list({ rows }), open: true, onToggle: noop, onChoose: noop }));
    expect(out).toContain("Show more (35)");
    expect(out).toContain("Find an old value");
    expect(out).not.toContain("G59");
  });
  it("matches typed codes and decides when Keep makes sense", () => {
    const o = [{ value: "VAT-S", label: "Standard" }];
    expect(optionFor(o, "vat-s")?.value).toBe("VAT-S");
    expect(optionFor(o, "standard")?.value).toBe("VAT-S");
    expect(optionFor(o, "zzz")).toBeUndefined();
    expect(canKeep({ old_value: "VAT-S", new_value: null, used: 1 }, o)).toBe(true);
    expect(canKeep({ old_value: "VAT-OLD", new_value: null, used: 1 }, o)).toBe(false);
    expect(canKeep({ old_value: "A", new_value: null, used: 1 }, [])).toBe(true);
    expect(canKeep({ old_value: "A", new_value: "A", used: 1 }, [])).toBe(false);
  });
  it("shows an empty state when the object has no lists", () => {
    expect(html(el(ValuesView, { lists: [], open: () => true, onToggle: noop, onChoose: noop, save: idle }))).toContain("No values to change");
  });
});

describe("Records tab", () => {
  const view = { filter: "", setFilter: noop, text: "", setText: noop, page: 0, loading: false, error: null, retry: noop, hasPrev: false, onPrev: noop, onNext: noop, openId: null, onOpen: noop, onValues: noop, empty: "No records read yet." };
  it("lists records with state and the problem in plain words", () => {
    const out = html(el(RecordsView, { ...view, data: { rows: [rec({}), rec({ id: "r2", key: "V-2", state: "ready", problems: [] })], next: "r2" } }));
    expect(out).toContain("V-00217");
    expect(out).toContain("VAT-OLD has no new value");
    expect(out).toContain("Waiting");
    expect(out).toContain("Search records");
    expect(out).toContain("Not loaded");
    expect(out).toContain("Next");
  });
  it("opens a record and marks the values that changed", () => {
    const out = html(el(RecordsView, { ...view, openId: "r1", data: { rows: [rec({})], next: null } }));
    expect(out).toContain("Old system");
    expect(out).toContain("LOCAL");
    expect(out).toContain("(changed)");
    expect(out).toContain("Choose a new value");
    expect(out).toContain("NOR-V-00217");
  });
  it("does not mark an unchanged value", () => {
    expect(isChanged({ old: "A", new: "A" })).toBe(false);
    expect(isChanged({ old: null, new: "" })).toBe(false);
    expect(isChanged({ old: "A", new: null })).toBe(true);
    expect(html(el(BeforeAfter, { r: rec({ problems: [], rows: [{ label: "Number", old: "V1", new: "V1" }] }), onValues: noop }))).not.toContain("(changed)");
  });
  it("covers empty, loading and error", () => {
    expect(html(el(RecordsView, { ...view, data: { rows: [], next: null } }))).toContain("No records read yet.");
    expect(html(el(RecordsView, { ...view, data: null, loading: true }))).toContain('aria-label="Loading"');
    const bad = html(el(RecordsView, { ...view, data: null, error: "The server did not answer." }));
    expect(bad).toContain("The server did not answer.");
    expect(bad).toContain("Try again");
  });
});

describe("Runs tab", () => {
  const props = { activity: null, failedObject: "ledger_balances", stopping: false, error: null, onStop: noop, onRecords: noop, onStart: noop };
  it("lists newest first, with a link to the records for gaps", () => {
    const runs = [run({}), run({ id: "u2", no: 2, status: "gaps", loaded: 35000, failed: 262 })];
    const out = html(el(RunsView, { ...props, runs }));
    expect(out.indexOf("Test run 2")).toBeLessThan(out.indexOf("Test run 1"));
    expect(out).toContain("With gaps");
    expect(out).toContain("See the records");
    expect(out).toContain("35,262");
    expect(newestFirst(runs)[0].no).toBe(2);
  });
  it("shows live progress and Stop for the running one", () => {
    const out = html(el(RunsView, { ...props, runs: [run({ status: "running", finished_at: null, loaded: 0 })], activity: { label: "Loading vendors", done: 300, total: 1200 } }));
    expect(out).toContain("Stop");
    expect(out).toContain('aria-valuenow="25"');
    expect(out).toContain("Loading vendors, 300 of 1,200");
  });
  it("shows why a run failed, and an empty state with the next step", () => {
    expect(html(el(RunsView, { ...props, runs: [run({ status: "failed", message: "The sign-in was refused." })] }))).toContain("The sign-in was refused.");
    const empty = html(el(RunsView, { ...props, runs: [] }));
    expect(empty).toContain("No runs yet");
    expect(empty).toContain("Start test run");
  });
  it("finds where the failed records are", () => {
    expect(firstFailed({ objects })).toBe("ledger_balances");
    expect(firstFailed({ objects: [obj({})] })).toBeNull();
  });
});

describe("Totals tab", () => {
  const line = (p: Partial<TotalsView["rows"][number]>): TotalsView["rows"][number] =>
    ({ metric: "debit", label: "Trial balance, debit", company: "ANT1", old_amount: 100, new_amount: 100, difference: 0, match: true, object: "ledger_balances", from_rows: false, ...p });
  const totals: TotalsView = {
    run: run({ no: 2 }), currency: "SAR", can_sign: false, why_not: "Two totals differ.",
    rows: [line({}), line({ metric: "vendors", label: "We owe vendors", old_amount: 6118402.75, new_amount: 6097302.75, difference: 21100, match: false, object: "vendor_invoices" }), line({ metric: "stock", label: "Stock value", new_amount: null, difference: null, match: false, object: "stock_on_hand" })],
  };
  it("puts differences first and offers See why", () => {
    const out = html(el(TotalsTable, { view: totals, onWhy: noop }));
    expect(out.indexOf("Stock value")).toBeLessThan(out.indexOf("We owe vendors"));
    expect(out.indexOf("We owe vendors")).toBeLessThan(out.indexOf("Trial balance, debit"));
    expect(out).toContain("See why We owe vendors differs");
    expect(out).toContain("6,118,402.75");
    expect(out).toContain("Not read");
    expect(out).toContain("Match");
    expect(out).toContain("Two totals differ.");
    expect(out).not.toContain(">Sign off<");
  });
  it("explains an old amount summed from the records", () => {
    const tipFor = (from_rows: boolean) => html(el(TotalsTable, { view: { ...totals, rows: [line({ from_rows })] }, onWhy: noop }));
    expect(tipFor(true)).toContain("About Old system amount");
    expect(tipFor(false)).not.toContain("About Old system amount");
  });
  it("says when it can be signed off", () => {
    expect(html(el(TotalsTable, { view: { ...totals, can_sign: true, why_not: null, rows: [line({})] }, onWhy: noop }))).toContain("Old and new match");
  });
  it("sorts by size of the difference", () => {
    expect(sortLines(totals.rows).map((r) => r.metric)).toEqual(["stock", "vendors", "debit"]);
  });
});

describe("Upload panel", () => {
  it("asks for the file and the company, and links the template", () => {
    const view = { companies: [{ old_code: "NOR", old_name: "Al Noor", mode: "as_is" }, { old_code: "TST", old_name: "Test", mode: "skip" }, { old_code: "NOI", old_name: "Industries", mode: "as_is" }] } as unknown as ProjectView;
    const out = html(el(UploadForm, { id: "p1", view, object: "vendors", company: "NOR", setCompany: noop, onFile: noop, file: null, busy: false, error: null, result: { rows: 1126, columns: ["A", "B"] } }));
    expect(out).toContain("Al Noor (NOR)");
    expect(out).not.toContain("Test (TST)");
    expect(out).toContain("/template");
    expect(out).toContain("1,126 rows");
  });
});

describe("Object page", () => {
  const detail: ObjectDetail = { object: obj({}), fields: [], source_columns: [], values: [list({})], model: null, can_read_model: false, proposal: null, keep: null };
  const view = { objects, companies: [] } as unknown as ProjectView;
  const props = { id: "p1", object: "vendors" as const, view, detail, setTab: noop, act: noop, reload: async () => undefined, setView: noop };
  it("has a back arrow, the object's name and the three tabs with the undecided count", () => {
    const out = html(el(ObjectScreenView, { ...props, tab: "fields" }));
    expect(out).toContain("/migration/p1?tab=data");
    expect(out).toContain("<h1>Vendors</h1>");
    for (const t of ["Fields", "Values", "Records"]) expect(out).toContain(t);
    expect(out).toContain('class="bpm-tab-count">1<');
  });
  it("shows the values tab", () => {
    expect(html(el(ObjectScreenView, { ...props, tab: "values" }))).toContain("VAT-OLD");
  });
});

describe("explanations behind the i", () => {
  it("hold to two sentences and 160 characters", () => {
    for (const [k, t] of Object.entries(TIPS)) expect({ k, p: tipTextProblems(t) }).toEqual({ k, p: [] });
  });
});
