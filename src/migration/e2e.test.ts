// The whole product, from a new migration to the live system, through the web addresses. Real router, engine, runner, store (memory),
// sources, targets and Dynamics client. Fakes only at the outer edges: the Dynamics web services, and the bridge program, which posts
// gzipped rows to the bridge address as the script does. The fakes follow what our code expects of Dynamics: this proves our side, not theirs.
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { FetchLike, Metric, ObjectId, OnlineProduct, ProjectView, SourceRow, SystemRow, TotalsView } from "./contract";
import { OBJECT_IDS } from "./contract";
import { handle } from "./api/router";
import type { ApiDeps, Gate } from "./api/deps";
import { hashToken } from "./bridge/token";
import { createOnlineClient } from "./online/client";
import { BRIDGE_PACKS, ONLINE_PACKS } from "./sources";
import { memoryStore, newMemoryWorld } from "./store/memory";
import { createBcTarget } from "./targets/bc";
import { readFile } from "./targets/bc/rapidstart";
import { foTarget } from "./targets/fo";
import { readZip } from "./targets/fo/zip";

type Row = Record<string, unknown>;
const answer = (body: unknown, status = 200): Response => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const SIGN_IN = "login.microsoftonline.com";
const token = () => answer({ access_token: "token-abcdef", expires_in: 3600 });

/** "a eq 'x' and b eq 'y'", "a eq 'x' or a eq 'y'", "n ge 1 and n le 5". A condition on a column the row does not have is left aside. */
function matches(row: Row, filter: string | null): boolean {
  if (!filter) return true;
  if (filter.includes(" or ")) return filter.split(" or ").some((f) => matches(row, f));
  return filter.split(" and ").every((part) => {
    const range = /^(\w+) (ge|le) (\d+)$/.exec(part);
    if (range) return range[2] === "ge" ? Number(row[range[1]]) >= Number(range[3]) : Number(row[range[1]]) <= Number(range[3]);
    const eq = /^(\w+) eq '(.*)'$/.exec(part);
    if (!eq || !(eq[1] in row)) return true;
    const want = eq[2].toLowerCase(), have = String(row[eq[1]]).toLowerCase();
    return want.endsWith(" *") ? have.startsWith(want.slice(0, -1)) : have === want;
  });
}

// ---- the web addresses -----------------------------------------------------------------------------------------------------------------

function harness(fetch: FetchLike) {
  const world = newMemoryWorld();
  let clock = new Date("2027-01-05T08:00:00Z").getTime();
  const now = () => new Date(clock);
  let n = 0;
  const bc = createBcTarget({ now, random: () => (++n % 1000) / 1000 });
  const depsFor = (tenant: string): ApiDeps => {
    const store = memoryStore(tenant, { world, now });
    const unseal = (t: string) => t.replace(/^sealed:/, "");
    return {
      store, userId: "11111111-2222-3333-4444-555555555555", seal: (t) => `sealed:${t}`, unseal, now, audit: async () => {},
      runner: {
        store, bridgePacks: BRIDGE_PACKS, onlinePacks: ONLINE_PACKS, targets: { fo: foTarget, bc }, now,
        client: async (s: SystemRow) => createOnlineClient({ product: s.product as OnlineProduct, config: s.config, secrets: JSON.parse(unseal(s.secrets ?? "{}")), fetch, now, sleep: async () => {} }),
      },
    };
  };
  const deps = depsFor("t1");
  const gate: Gate = {
    admin: async () => deps,
    bridge: async (t) => {
      const b = world.bridges.find((x) => x.token_hash === hashToken(t) && !x.revoked_at);
      return b ? { deps: depsFor(b.tenant_id), projectId: b.project_id } : null;
    },
    cron: async () => null,
    forTenant: async (t) => depsFor(t),
  };
  const send = async (method: string, path: string, init: RequestInit = {}) => {
    const res = await handle(new Request(`https://app.example.com/api/migration/${path}`, { method, ...init }), path.split("/"), gate);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const call = async <T = any>(method: string, path: string, body?: unknown, expected?: number): Promise<T> => {
    const r = await send(method, path, body === undefined ? {} : body instanceof FormData ? { body } : { body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    if (expected !== undefined) expect([path, r.status, r.body]).toEqual([path, expected, expect.anything()]);
    else if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as T;
  };
  /** What the screen does: tick while there is work, a few seconds apart; the bridge program asks in between. */
  const drive = async (id: string, between: () => Promise<void> = async () => {}): Promise<ProjectView> => {
    let view = await call<ProjectView>("GET", `projects/${id}`);
    for (let i = 0; i < 600; i += 1) {
      await between();
      clock += 20_000;
      view = await call<ProjectView>("POST", `projects/${id}/tick`);
      if (!view.activity) return view;
    }
    throw new Error(`Still working: ${JSON.stringify(view.activity)} ${view.problem}`);
  };
  return { world, send, call, drive };
}
type Harness = ReturnType<typeof harness>;

const newProject = async (h: Harness, body: Record<string, unknown>) => (await h.call<{ id: string }>("POST", "projects", { kind: "full", cutover: "2026-12-31", ...body })).id;
const connect = async (h: Harness, id: string, role: string, url: string) => {
  await h.call("PUT", `projects/${id}/systems/${role}`, { url, directory_id: "contoso.onmicrosoft.com", client_id: "app-1", client_secret: "secret-value" });
  expect(await h.call("POST", `projects/${id}/systems/${role}/test`)).toMatchObject({ ok: true });
};
const onlyThese = async (h: Harness, id: string, wanted: ObjectId[]) => {
  const view = await h.call<ProjectView>("GET", `projects/${id}`);
  for (const o of view.objects) if (o.included !== wanted.includes(o.id)) await h.call("PATCH", `projects/${id}/objects/${o.id}`, { included: wanted.includes(o.id) });
};
const amounts = (t: TotalsView) => Object.fromEntries(t.rows.map((r) => [r.metric, [r.old_amount, r.new_amount, r.match]]));
const summary = (v: ProjectView) => ({ waiting: v.waiting, problem: v.problem, run: v.runs.map((r) => [r.kind, r.status, r.message]).at(0) });

// ---- Finance & Operations --------------------------------------------------------------------------------------------------------------

function fakeFo() {
  const envs = new Map<string, { sets: Map<string, Row[]> }>();
  const blobs = new Map<string, Uint8Array>();
  let blob = 0;
  const env = (host: string) => {
    let e = envs.get(host);
    if (!e) {
      e = { sets: new Map<string, Row[]>(Object.entries({
        LegalEntities: [{ LegalEntityId: "KW01", Name: "Kuwait" }],
        Ledgers: [{ LegalEntityId: "KW01", ChartOfAccounts: "COA", AccountingCurrency: "KWD" }],
        JournalNames: [{ dataAreaId: "KW01", Name: "OPEN", Type: "Daily", OffsetAccountType: "Ledger", OffsetAccountDisplayValue: "9999" }],
        Currencies: [{ CurrencyCode: "KWD" }, { CurrencyCode: "USD" }],
        CustomerGroups: [{ dataAreaId: "KW01", CustomerGroupId: "DOM" }],
        VendorGroups: [{ dataAreaId: "KW01", VendorGroupId: "LOC" }],
        LedgerJournalHeaders: [], LedgerJournalLines: [],
      })) };
      envs.set(host, e);
    }
    return e;
  };
  const set = (host: string, name: string): Row[] => {
    const s = env(host).sets;
    if (!s.has(name)) s.set(name, []);
    return s.get(name) as Row[];
  };
  const upsert = (rows: Row[], row: Row, keys: string[]) => {
    const at = rows.findIndex((r) => keys.every((k) => r[k] === row[k]));
    if (at >= 0) rows[at] = row; else rows.push(row);
  };
  const importPackage = (host: string, bytes: Uint8Array, company: string) => {
    for (const f of readZip(bytes)) {
      const xml = new TextDecoder().decode(f.data).split("<Document>")[1];
      if (!xml) continue;
      for (const m of xml.matchAll(/<([A-Z][A-Z0-9_]*)>\n([\s\S]*?)<\/\1>/g)) {
        const row = Object.fromEntries([...m[2].matchAll(/<([A-Z0-9_]+)>([^<]*)<\/\1>/g)].map((c) => [c[1], c[2]]));
        if (m[1] === "LEDGERJOURNALHEADERENTITY") {
          upsert(set(host, "LedgerJournalHeaders"), { dataAreaId: company, JournalBatchNumber: row.JOURNALBATCHNUMBER, Description: row.DESCRIPTION }, ["dataAreaId", "JournalBatchNumber"]);
        } else if (m[1] === "LEDGERJOURNALLINEENTITY") {
          upsert(set(host, "LedgerJournalLines"), {
            dataAreaId: company, JournalBatchNumber: row.JOURNALBATCHNUMBER, LineNumber: row.LINENUMBER, AccountType: row.ACCOUNTTYPE, Account: row.ACCOUNTDISPLAYVALUE,
            DebitAmount: Number(row.DEBITAMOUNT ?? 0), CreditAmount: Number(row.CREDITAMOUNT ?? 0), CurrencyCode: row.CURRENCYCODE, ExchRate: Number(row.EXCHRATE ?? 0),
            Offset: row.OFFSETACCOUNTDISPLAYVALUE, Text: row.TEXT,
          }, ["dataAreaId", "JournalBatchNumber", "LineNumber"]);
        } else set(host, m[1]).push({ company, ...row });
      }
    }
  };
  const fetch: FetchLike = async (address, init) => {
    const url = new URL(String(address));
    if (url.hostname === SIGN_IN) return token();
    if (url.hostname.endsWith("blob.core.windows.net")) { blobs.set(url.pathname, init?.body as Uint8Array); return answer(undefined, 201); }
    const name = url.pathname.slice("/data/".length);
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Row) : null;
    if (name.startsWith("DataManagementDefinitionGroups/")) {
      const action = name.split(".").at(-1);
      if (action === "GetAzureWriteUrl") { blob += 1; return answer({ value: JSON.stringify({ BlobId: `b${blob}`, BlobUrl: `https://fake.blob.core.windows.net/b${blob}?sig=1` }) }); }
      if (action === "ImportFromPackageAsync") {
        importPackage(url.hostname, blobs.get(new URL(String(body?.packageUrl)).pathname) as Uint8Array, String(body?.legalEntityId));
        return answer({ value: body?.executionId });
      }
      if (action === "GetExecutionSummaryStatus") return answer({ value: "Succeeded" });
      return answer({ value: "" });
    }
    if (init?.method === "POST") { set(url.hostname, name).push(body as Row); return answer(body, 201); }
    return answer({ value: set(url.hostname, name).filter((r) => matches(r, url.searchParams.get("$filter"))) });
  };
  return { fetch, lines: (host: string) => set(host, "LedgerJournalLines"), imported: (host: string, target: string) => set(host, target) };
}

const FILES: Partial<Record<ObjectId, string>> = {
  main_accounts: "Number,Name,Type\n1000,Cash,balance_sheet\n1200,Trade receivables,balance_sheet\n2000,Trade payables,balance_sheet\n3000,Equity,balance_sheet\n9999,Opening balances,balance_sheet\n",
  customers: "Number,Name,Group,Currency\nC001,Al Salem,DOM,KWD\nC002,Gulf Trading,DOM,USD\n",
  vendors: "Number,Name,Group,Currency\nV001,Desert Steel,LOC,KWD\n",
  customer_invoices: "Invoice,Customer,Date,Currency,Open amount,Open amount in company currency\nINV-1,C001,2026-10-01,KWD,1234.567,1234.567\nINV-2,C002,2026-10-05,USD,100.00,30.625\n",
  vendor_invoices: "Invoice,Vendor,Date,Currency,Open amount,Open amount in company currency\nBILL-1,V001,2026-11-02,KWD,500.005,500.005\n",
  // Written the European way: semicolons and a decimal comma.
  ledger_balances: "Account;Debit;Credit\n1000;5.000,125;0\n1200;1.265,192;0\n2000;0;500,005\n3000;0;5.765,312\n",
};
const upload = (h: Harness, id: string, object: ObjectId, text: string, company = "001", expected?: number) => {
  const form = new FormData();
  form.set("file", new File([text], `${object}.csv`));
  form.set("company", company);
  return h.call("POST", `projects/${id}/objects/${object}/file`, form, expected);
};

describe("files into Finance & Operations", () => {
  it("reads, warns about control accounts, loads to test, matches to the third decimal, is signed off and goes live", async () => {
    const fo = fakeFo();
    const h = harness(fo.fetch);
    const id = await newProject(h, { name: "Files to F&O", source_type: "files", target_type: "fo", access: "files" });
    const TEST = "test.operations.dynamics.com", LIVE = "live.operations.dynamics.com";
    await connect(h, id, "target_test", `https://${TEST}`);
    await connect(h, id, "target_live", `https://${LIVE}`);
    const objects = Object.keys(FILES) as ObjectId[];
    await onlyThese(h, id, objects);
    for (const o of objects) await upload(h, id, o, FILES[o] as string);
    await h.call("PUT", `projects/${id}/companies`, { rows: [{ old_code: "001", old_name: "Kuwait", old_currency: null, mode: "change", new_code: "KW01", new_name: "Kuwait", new_currency: "KWD", key_prefix: "", restart_numbers: true }] });
    let view = await h.drive(id);
    expect(view.waiting).toEqual([]);
    expect(view.warnings).toHaveLength(1);

    await h.call("PATCH", `projects/${id}`, { control_accounts: "1200, 2000" });
    view = await h.drive(id);
    expect(view.warnings).toEqual([]);

    await h.call("POST", `projects/${id}/runs`);
    view = await h.drive(id);
    expect(summary(view)).toEqual({ waiting: [], problem: null, run: ["test", "done", null] });
    let totals = await h.call<TotalsView>("GET", `projects/${id}/totals`);
    expect(amounts(totals)).toEqual({
      debit: [6265.317, 6265.317, true], credit: [6265.317, 6265.317, true], customers: [1265.192, 1265.192, true], vendors: [500.005, 500.005, true],
    });
    expect(totals.can_sign).toBe(true);
    // The control account lines go against the offset account itself; the sub-ledger journals post the control accounts.
    const control = fo.lines(TEST).filter((l) => l.Text === "Opening balance (control account)");
    expect(control.map((l) => `${l.Account}/${l.Offset} ${l.DebitAmount} ${l.CreditAmount}`).sort()).toEqual(["9999/9999 0 500.005", "9999/9999 1265.192 0"]);
    expect(fo.lines(TEST).filter((l) => l.AccountType === "Ledger" && (l.Account === "1200" || l.Account === "2000"))).toEqual([]);
    expect(fo.lines(TEST).filter((l) => l.AccountType === "Cust").map((l) => `${l.DebitAmount} ${l.CurrencyCode}`).sort()).toEqual(["100 USD", "1234.567 KWD"]);

    expect((await h.call<ProjectView>("POST", `projects/${id}/sign`)).project.stage).toBe("signed_off");
    expect(fo.lines(LIVE)).toEqual([]);
    await h.call("POST", `projects/${id}/final`);
    view = await h.drive(id);
    expect(summary(view)).toEqual({ waiting: [], problem: null, run: ["final", "done", null] });
    expect(view.project.stage).toBe("live");
    expect(fo.lines(LIVE)).toHaveLength(fo.lines(TEST).length);
    totals = await h.call<TotalsView>("GET", `projects/${id}/totals`);
    expect(totals.rows.every((r) => r.match)).toBe(true);
  }, 60_000);

  it("refuses a file whose rows share a key, or whose numbers cannot be read one way", async () => {
    const h = harness(fakeFo().fetch);
    const id = await newProject(h, { name: "Bad files", source_type: "files", target_type: "fo", access: "files" });
    await onlyThese(h, id, ["customers", "customer_invoices", "ledger_balances"]);
    const twice = await h.call("POST", `projects/${id}/objects/customers/file`, form("customers", "Number,Name,Group\nC1,One,DOM\nC2,Two,DOM\nC1,Other,DOM\n"), 422);
    expect(twice.error).toContain("rows 2 and 4 (C1)");
    const unsure = await h.call("POST", `projects/${id}/objects/ledger_balances/file`, form("ledger_balances", "Account;Debit;Credit\n1000;1.500;0\n2000;0;1.500\n"), 422);
    expect(unsure.error).toContain("can be read two ways");
    const mixed = await h.call("POST", `projects/${id}/objects/ledger_balances/file`, form("ledger_balances", "Account;Debit;Credit\n1000;1500,50;0\n2000;0;1500.50\n"), 422);
    expect(mixed.error).toContain("two ways");
    expect((await h.call<ProjectView>("GET", `projects/${id}`)).objects.reduce((t, o) => t + o.total, 0)).toBe(0);
    // In a file with a decimal comma "1.500" is fifteen hundred.
    await upload(h, id, "ledger_balances", "Account;Debit;Credit\n1000;1.500;0,00\n2000;0;1.500\n");
    const view = await h.drive(id);
    const rows = await h.call("GET", `projects/${id}/objects/ledger_balances/records`);
    expect(view.objects.find((o) => o.id === "ledger_balances")?.total).toBe(2);
    expect(JSON.stringify(rows)).toContain("1500");
  }, 30_000);
});
const form = (object: ObjectId, text: string, company = "001"): FormData => {
  const f = new FormData();
  f.set("file", new File([text], `${object}.csv`));
  f.set("company", company);
  return f;
};

// ---- AX 2012 through the bridge into Business Central ------------------------------------------------------------------------------------

const AX: Partial<Record<ObjectId, Row[]>> = {
  main_accounts: ["1000", "1200", "1400", "2000", "3000"].map((a) => ({ MainAccountId: a, Name: `Account ${a}`, Type: "balance_sheet", IsSuspended: 0 })),
  customer_groups: [{ CustGroup: "DOM", Name: "Domestic" }],
  vendor_groups: [{ VendGroup: "LOC", Name: "Local" }],
  item_groups: [{ ItemGroupId: "G1", Name: "Goods" }],
  units: [{ Symbol: "PCS", Description: "Pieces" }],
  warehouses: [{ InventLocationId: "WH1", Name: "Main store", InventSiteId: "S1" }],
  customers: [{ AccountNum: "C001", Name: "Al Salem", CustGroup: "DOM", Currency: "KWD", Blocked: 0 }],
  vendors: [{ AccountNum: "V001", Name: "Desert Steel", VendGroup: "LOC", Currency: "KWD", Blocked: 0 }],
  items: [{ ItemId: "IT1", Name: "Bolt", ItemGroupId: "G1", ItemType: "stock", UnitId: "PCS", SalesPrice: 15, CostPrice: 12.75, NetWeight: 1, Stopped: 0 }],
  customer_invoices: [{ Invoice: "INV-1", AccountNum: "C001", TransDate: "2026-10-01", DueDate: "2026-11-01", CurrencyCode: "KWD", AmountCur: 50.125, AmountMST: 50.125 }],
  vendor_invoices: [
    { Invoice: "BILL-1", AccountNum: "V001", TransDate: "2026-11-02", CurrencyCode: "KWD", AmountCur: 20, AmountMST: 20 },
    { Invoice: "BILL-2", AccountNum: "V001", TransDate: "2026-11-03", CurrencyCode: "KWD", AmountCur: 10.25, AmountMST: 10.25 },
  ],
  ledger_balances: [["1000", 100.005, 0], ["1200", 50.125, 0], ["1400", 25.5, 0], ["2000", 0, 30.25], ["3000", 0, 145.38]].map(([a, d, c]) => ({ MainAccountId: a, LedgerDimension: null, Debit: d, Credit: c })),
  stock_on_hand: [{ ItemId: "IT1", InventLocationId: "WH1", PhysicalInvent: 2, InventValue: 25.5 }],
};
const AX_TOTALS: Record<Metric, number> = { debit: 175.63, credit: 175.63, customers: 50.125, vendors: 30.25, stock: 25.5, bank: 0 };

/** The bridge program: asks for the next statement, "runs" it, and posts the rows back, gzipped like bridge/script.ts. */
function bridgeProgram(h: Harness, key: string) {
  const pack = BRIDGE_PACKS.ax2012!;
  const ctx = { company: "no1", schema: {}, cutover: "2026-12-31" };
  const table = (rows: Row[]) => {
    const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    return { columns, rows: rows.map((r) => columns.map((c) => r[c] ?? null)) };
  };
  const run = (sql: string) => {
    if (sql === pack.companiesSql) return table([{ code: "no1", name: "Al Noor", currency: "KWD" }]);
    if (sql === pack.schemaSql) return { columns: ["table_name", "column_name"], rows: [] };
    for (const o of OBJECT_IDS) if (sql === pack.sql(o, ctx)) return table(AX[o] ?? []);
    for (const m of Object.keys(AX_TOTALS) as Metric[]) if (sql === pack.totalSql(m, ctx)) return table([{ amount: AX_TOTALS[m] }]);
    throw new Error(`A statement nobody wrote: ${sql.slice(0, 200)}`);
  };
  const post = async (path: string, body: unknown) => {
    const r = await h.send("POST", `bridge/${path}`, {
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "content-encoding": "gzip" },
      body: new Uint8Array(gzipSync(JSON.stringify(body))),
    });
    expect([path, r.status, r.body?.error]).toEqual([path, 200, undefined]);
    return r.body;
  };
  return {
    hello: () => post("hello", { version: "1.0.0", machine: "SQLSRV01" }),
    pump: async () => {
      for (let i = 0; i < 100; i += 1) {
        const next = await post("next", {});
        if (!next.job) return;
        await post("rows", { job: next.job.id, seq: 1, ...run(next.job.sql), done: true });
      }
    },
  };
}

type BcEnv = { sets: Map<string, Row[]>; packages: Map<string, { code: string; file: Uint8Array; importStatus: string; applyStatus: string }>; lines: Row[] };
function fakeBc() {
  const envs = new Map<string, BcEnv>();
  let ids = 0;
  const faults = { loseImport: 0, loseApply: 0, dropDocument: "" };
  const env = (name: string): BcEnv => {
    let e = envs.get(name);
    if (!e) {
      e = { sets: new Map(Object.entries({ companies: [{ id: "c1", name: "CRONUS", displayName: "CRONUS" }], generalLedgerSetup: [{ localCurrencyCode: "KWD" }] })), packages: new Map(), lines: [] };
      envs.set(name, e);
    }
    return e;
  };
  const set = (e: BcEnv, name: string): Row[] => {
    if (!e.sets.has(name)) e.sets.set(name, []);
    return e.sets.get(name) as Row[];
  };
  const apply = (e: BcEnv, file: Uint8Array) => {
    for (const t of readFile(file).tables) {
      for (const r of t.rows as Record<string, string>[]) {
        if (t.id === 15) {
          if (!set(e, "accounts").some((a) => a.number === r.No)) set(e, "accounts").push({ id: `a${++ids}`, number: r.No, displayName: r.Name });
        } else if (t.id === 81) {
          if (faults.dropDocument && r.DocumentNo === faults.dropDocument) { faults.dropDocument = ""; continue; }
          e.lines.push({ id: `l${++ids}`, batch: r.JournalBatchName, lineNumber: Number(r.LineNo), amount: Number(r.Amount), comment: r.Comment, account: r.AccountNo, balancing: r.BalAccountNo, document: r.DocumentNo });
        } else set(e, `table${t.id}`).push(r);
      }
    }
  };
  /** One call of the API v2.0, also used for every operation inside $batch. */
  const api = (e: BcEnv, method: string, path: string, url: URL, body: Row | null): { status: number; body: unknown } => {
    const filter = url.searchParams.get("$filter");
    const lines = /^companies\(c1\)\/journals\(([^)]+)\)\/journalLines$/.exec(path);
    if (lines) {
      const code = set(e, "journals").find((j) => j.id === lines[1])?.code;
      return { status: 200, body: { value: e.lines.filter((l) => l.batch === code && matches(l, filter)) } };
    }
    const line = /^companies\(c1\)\/journalLines\(([^)]+)\)$/.exec(path);
    if (line && method === "DELETE") { e.lines = e.lines.filter((l) => l.id !== line[1]); return { status: 204, body: null }; }
    const m = /^(?:companies\(c1\)\/)?(\w+)(?:\(([^)]+)\))?$/.exec(path);
    if (!m) return { status: 200, body: { value: [] } };
    const rows = set(e, m[1]);
    if (method === "POST") {
      const made = { id: `r${++ids}`, ...body, ...(m[1] === "journals" ? { templateDisplayName: "GENERAL" } : {}) };
      rows.push(made);
      return { status: 201, body: made };
    }
    if (method === "PATCH") { Object.assign(rows.find((r) => r.id === m[2]) ?? {}, body); return { status: 200, body: {} }; }
    return { status: 200, body: { value: rows.filter((r) => matches(r, filter)) } };
  };
  const fetch: FetchLike = async (address, init) => {
    const url = new URL(String(address));
    if (url.hostname === SIGN_IN) return token();
    const [, , name, ...rest] = url.pathname.split("/");
    const e = env(name);
    const path = rest.join("/");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" && init.body ? (JSON.parse(init.body) as Row) : null;
    if (path.startsWith("api/v2.0/")) {
      const inner = path.slice("api/v2.0/".length);
      if (inner === "$batch") {
        const requests = (body as unknown as { requests: { id: string; method: string; url: string; body?: Row }[] }).requests;
        return answer({ responses: requests.map((r) => { const u = new URL(`https://x/${r.url}`); return { id: r.id, ...api(e, r.method, u.pathname.slice(1), u, r.body ?? null) }; }) });
      }
      const res = api(e, method, inner, url, body);
      return answer(res.body, res.status);
    }
    const auto = /^api\/microsoft\/automation\/v2\.0\/companies\(c1\)\/configurationPackages(?:\(([^)]+)\))?(.*)$/.exec(path);
    if (auto) {
      const [, pid, tail] = auto;
      if (!pid) {
        const made = `p${++ids}`;
        e.packages.set(made, { code: String(body?.code), file: new Uint8Array(), importStatus: "No", applyStatus: "No" });
        return answer({ id: made }, 201);
      }
      const p = e.packages.get(pid)!;
      if (tail.startsWith("/file(")) { p.file = init?.body as Uint8Array; return answer(undefined, 204); }
      if (tail === "/Microsoft.NAV.import") {
        p.importStatus = "Completed";
        if (faults.loseImport > 0) { faults.loseImport -= 1; throw new Error("connection reset"); }
        return answer(undefined, 204);
      }
      if (tail === "/Microsoft.NAV.apply") {
        apply(e, p.file);
        p.applyStatus = "Completed";
        if (faults.loseApply > 0) { faults.loseApply -= 1; throw new Error("connection reset"); }
        return answer(undefined, 204);
      }
      return answer({ id: pid, code: p.code, importStatus: p.importStatus, applyStatus: p.applyStatus, numberOfErrors: 0 });
    }
    return answer({ error: { message: "not found" } }, 404);
  };
  return { fetch, faults, env };
}

describe("AX 2012 through the bridge into Business Central", () => {
  it("survives lost answers, asks for the stock tick, keeps a gap open for a second final load and adds nothing twice", async () => {
    const bc = fakeBc();
    const h = harness(bc.fetch);
    const id = await newProject(h, { name: "AX to BC", source_type: "ax2012", target_type: "bc", access: "bridge" });
    await connect(h, id, "target_test", "Sandbox");
    await connect(h, id, "target_live", "Production");
    await onlyThese(h, id, Object.keys(AX) as ObjectId[]);
    const bridge = bridgeProgram(h, (await h.call<{ token: string }>("POST", `projects/${id}/bridge`, undefined, undefined)).token);
    await bridge.hello();
    expect((await h.call<ProjectView>("GET", `projects/${id}`)).bridge).toMatchObject({ connected: true, machine: "SQLSRV01" });

    await h.call("POST", `projects/${id}/read`);
    let view = await h.drive(id, bridge.pump);
    expect(view.companies.map((c) => [c.old_code, c.old_currency])).toEqual([["no1", "KWD"]]);
    await h.call("PUT", `projects/${id}/companies`, { rows: [{ ...view.companies[0], mode: "change", new_code: "CRONUS", new_name: "CRONUS", new_currency: "KWD" }] });
    await h.call("PATCH", `projects/${id}`, { control_accounts: ["1200", "1400", "2000"] });
    view = await h.drive(id, bridge.pump);
    expect(summary(view)).toMatchObject({ waiting: [], problem: null });

    bc.faults.loseImport = 1;
    bc.faults.loseApply = 1;
    await h.call("POST", `projects/${id}/runs`);
    view = await h.drive(id, bridge.pump);
    expect(summary(view)).toEqual({ waiting: [], problem: null, run: ["test", "done", null] });
    expect(bc.faults).toMatchObject({ loseImport: 0, loseApply: 0 });
    const sandbox = () => bc.env("Sandbox").lines;
    // 5 ledger balances, 1 customer invoice, 2 vendor invoices: each once, although two answers were lost.
    expect(sandbox()).toHaveLength(8);
    expect(sandbox().filter((l) => l.account === "1200" || l.account === "1400" || l.account === "2000")).toEqual([]);

    let totals = await h.call<TotalsView>("GET", `projects/${id}/totals`);
    const stock = totals.rows.find((r) => r.metric === "stock")!;
    expect(stock).toMatchObject({ by_hand: true, match: false, old_amount: 25.5, new_amount: null });
    expect(totals.rows.filter((r) => r.metric !== "stock").map((r) => [r.metric, r.new_amount, r.match])).toEqual([["debit", 175.63, true], ["credit", 175.63, true], ["customers", 50.125, true], ["vendors", 30.25, true]]);
    expect(totals.can_sign).toBe(false);
    expect(totals.why_not).toContain("check by hand");
    await h.call("POST", `projects/${id}/sign`, undefined, 409);
    totals = await h.call<TotalsView>("PUT", `projects/${id}/checked`, { run_id: totals.run!.id, metric: "stock", company: stock.company, checked: true });
    expect(totals.can_sign).toBe(true);
    await h.call("POST", `projects/${id}/sign`);

    // The live system refuses one vendor invoice: the migration is not live, and only that one is sent again.
    bc.faults.dropDocument = "BILL-2";
    await h.call("POST", `projects/${id}/final`);
    view = await h.drive(id, bridge.pump);
    expect(summary(view).run?.slice(0, 2)).toEqual(["final", "gaps"]);
    expect(view.project.stage).toBe("signed_off");
    expect(view.next.title).toBe("Load what is missing");
    const live = () => bc.env("Production").lines;
    expect(live()).toHaveLength(7);
    await h.call("POST", `projects/${id}/final`);
    view = await h.drive(id, bridge.pump);
    expect(summary(view)).toEqual({ waiting: [], problem: null, run: ["final", "done", null] });
    expect(view.project.stage).toBe("live");
    expect(live().map((l) => l.document).sort()).toEqual([...sandbox().map((l) => l.document)].sort());
    totals = await h.call<TotalsView>("GET", `projects/${id}/totals`);
    expect(totals.rows.filter((r) => !r.by_hand).every((r) => r.match)).toBe(true);
  }, 90_000);
});
