import { describe, expect, it } from "vitest";
import type { ObjectId, RecordRow, RunRow, SourceRow } from "../contract";
import { OnlineError } from "../contract";
import { defaultFields } from "../engine/check";
import type { Harness, OldSystem } from "./harness";
import { COLUMNS, harness } from "./harness";
import { planCheck, planRead, planRun, PlanError, unansweredBatches } from "./plan";
import * as actions from "../api/actions";
import type { ApiDeps } from "../api/deps";
import { patchObject } from "../api/objects";
import { saveValues } from "../api/values";
import { proposeCompanies } from "./read";
import { tick } from "./tick";
import { acceptRows, nextBridgeJob } from "./bridgeRows";

const INCLUDE: ObjectId[] = ["customer_groups", "customers", "sales_orders", "sales_order_lines", "customer_invoices"];

const customer = (no: string, group: string, terms: string): SourceRow => ({ ACCOUNTNUM: no, NAME: `Customer ${no}`, CUSTGROUP: group, CURRENCY: "NOK", PAYMTERMID: terms });
const invoice = (no: string, party: string, amount: number): SourceRow => ({ INVOICE: no, ACCOUNTNUM: party, TRANSDATE: "2026-11-30T00:00:00", CURRENCY: "NOK", AMOUNTCUR: amount, AMOUNTMST: amount });
const line = (order: string, no: number): SourceRow => ({ SALESID: order, LINENUM: no, NAME: `Line ${no}`, QTY: 2, PRICE: 10 });

function oldSystem(): OldSystem {
  return {
    // The company list of this old system does not know the currency of SE; it is asked for separately.
    companies: [{ code: "NORDIC", name: "Nordic AS", currency: "NOK" }, { code: "SE", name: "Sverige AB", currency: null }],
    currencies: { SE: "NOK" },
    rows: {
      customer_groups: { NORDIC: [{ CUSTGROUP: "DOM", NAME: "Domestic" }, { CUSTGROUP: "EXP", NAME: "Export" }] },
      customers: { NORDIC: [customer("C1", "DOM", "30D"), customer("C2", "EXP", "N30"), customer("C3", "DOM", "N30")], SE: [customer("C1", "DOM", "N30")] },
      sales_orders: { NORDIC: [{ SALESID: "SO1", CUSTACCOUNT: "C1", CREATED: "2026-12-01" }, { SALESID: "SO2", CUSTACCOUNT: "C2", CREATED: "2026-12-02" }] },
      sales_order_lines: { NORDIC: [line("SO1", 1), line("SO2", 1), line("SO2", 2)] },
      customer_invoices: { NORDIC: [invoice("INV1", "C1", 100.1), invoice("INV2", "C2", 200.2), invoice("INV3", "C3", 0.3)], SE: [invoice("INV9", "C1", 50)] },
    },
  };
}

const bridgeProject = (extra: Partial<Parameters<typeof harness>[0]> = {}): Promise<Harness> =>
  harness({ source: "ax2012", target: "fo", access: "bridge", include: INCLUDE, old: oldSystem(), none: ["customer_groups:SE", "total:customers:SE"], testLists: { payment_terms: ["N30"], customer_group: ["EXP"] }, ...extra });

async function records(h: Harness, object: ObjectId): Promise<RecordRow[]> {
  return h.store.records(h.projectId, { object, limit: 1000 });
}
const lastRun = async (h: Harness): Promise<RunRow> => (await h.store.runs(h.projectId)).slice(-1)[0];
const counts = async (h: Harness) => {
  const out: Record<string, number> = {};
  for (const o of INCLUDE) for (const r of await records(h, o)) out[r.state] = (out[r.state] ?? 0) + 1;
  return out;
};
async function decide(h: Harness, old: string, value: string): Promise<void> {
  await h.store.saveValues(h.projectId, [{ list: "payment_terms", old_value: old, new_value: value, origin: "user", used: 1 }]);
  await planCheck(h.store, await h.project(), ["customers", "sales_orders", "sales_order_lines", "customer_invoices"]);
  await h.drive();
}
async function run(h: Harness, kind: "test" | "final"): Promise<RunRow> {
  await planRun(h.store, await h.project(), kind, null);
  await h.drive();
  return lastRun(h);
}
async function signOff(h: Harness, r: RunRow): Promise<void> {
  const totals = await h.store.totals(h.projectId, r.id);
  expect(r.status).toBe("done");
  expect(totals.length).toBeGreaterThan(0);
  expect(totals.every((t) => t.old_amount !== null && t.old_amount === t.new_amount)).toBe(true);
  await h.store.updateProject(h.projectId, { stage: "signed_off", signed_off_run: r.id, signed_off_at: h.deps.now().toISOString() });
}
const stop = async (h: Harness): Promise<void> => {
  await h.store.stopJobs(h.projectId);
  for (const r of await h.store.runs(h.projectId)) if (r.status === "running") await h.store.updateRun(r.id, { status: "stopped", finished_at: h.deps.now().toISOString(), message: "Stopped" });
};

describe("a migration from start to live, read through the bridge", () => {
  let h: Harness;

  it("reads: companies proposed, columns kept, rows stored once, control totals, first check", async () => {
    h = await bridgeProject();
    const mine = defaultFields("customer_groups", { code: "CUSTGROUP", name: null }).map((f) => (f.field === "name" ? { ...f, rule: "fixed" as const, fixed: "Group" } : f));
    await h.store.saveObject(h.projectId, "customer_groups", { fields: mine });
    await planRead(h.store, await h.project());
    await h.drive();

    const companies = await h.store.companies(h.projectId);
    expect(companies.map((c) => [c.old_code, c.mode, c.new_code, c.new_currency])).toEqual([["NORDIC", "change", "NORD", "NOK"], ["SE", "as_is", "SE", "NOK"]]);
    expect((await h.store.bridge(h.projectId))?.schema?.CUSTOMERS).toEqual(["ACCOUNTNUM", "NAME", "CUSTGROUP", "CURRENCY", "PAYMTERMID"]);

    const objects = await h.store.objects(h.projectId);
    expect(objects.find((o) => o.object === "customer_groups")?.fields).toEqual(mine);
    expect(objects.find((o) => o.object === "customers")?.fields).toEqual(defaultFields("customers", { ...Object.fromEntries(["tax_group", "tax_number", "address", "city", "postcode", "country", "phone", "email", "credit_limit", "blocked", "dimensions"].map((f) => [f, null])), ...COLUMNS.customers }));
    expect(objects.find((o) => o.object === "customers")).toMatchObject({ total: 4, ready: 3, waiting: 1, columns: ["ACCOUNTNUM", "NAME", "CUSTGROUP", "CURRENCY", "PAYMTERMID"] });

    // The first chunk of every job was sent twice.
    expect((await records(h, "customers")).length).toBe(4);
    expect((await records(h, "sales_order_lines")).length).toBe(3);
    // NORDIC: the old system's own total. SE: it has none there, so the rows read are added up.
    expect((await h.store.totals(h.projectId, null)).map((t) => [t.metric, t.company, t.old_amount]).sort()).toEqual([["customers", "NORDIC", 300.6], ["customers", "SE", 50]]);
    expect((await h.store.jobs(h.projectId)).filter((j) => j.kind === "currency").map((j) => [j.company, j.status])).toEqual([["SE", "done"]]);
  });

  it("checks: an old value nobody decided makes its record wait, and shows on the Values tab", async () => {
    const waiting = (await records(h, "customers")).filter((r) => r.state === "waiting");
    expect(waiting.map((r) => [r.old_company, r.old_key, r.problems[0].code, r.problems[0].value])).toEqual([["NORDIC", "C1", "no_value", "30D"]]);
    const values = await h.store.values(h.projectId, "payment_terms");
    expect(values.map((v) => [v.old_value, v.new_value, v.origin, v.used])).toEqual([["30D", null, "auto", 1], ["N30", "N30", "auto", 3]]);
    // EXP is already in the new test system: the existing group is used and nothing is loaded for it.
    expect((await records(h, "customer_groups")).map((r) => [r.old_key, r.state])).toEqual(expect.arrayContaining([["DOM", "ready"], ["EXP", "skipped"]]));
    // An order follows the new number of its customer; the merged-in prefix is empty here.
    expect((await records(h, "sales_orders")).map((r) => [r.new_company, r.data?.party])).toEqual(expect.arrayContaining([["NORD", "C1"], ["NORD", "C2"]]));
  });

  it("a decision is used by the next check and never overwritten by it", async () => {
    await decide(h, "30D", "N30");
    expect(await counts(h)).toEqual({ ready: 14, skipped: 1 });
    expect((await h.store.values(h.projectId, "payment_terms")).find((v) => v.old_value === "30D")).toMatchObject({ new_value: "N30", origin: "user" });
  });

  it("test run 1: what the new system refuses fails, the lines of a failed order fail with it, the run has gaps", async () => {
    h.test.refuse.set("C3", "Customer group DOM is not set up");
    h.test.refuse.set("SO2", "Order type missing");
    const r = await run(h, "test");
    expect(r).toMatchObject({ kind: "test", status: "gaps", loaded: 10, failed: 4, message: "4 records were not loaded" });
    expect((await h.project()).stage).toBe("testing");
    const c3 = (await records(h, "customers")).find((x) => x.old_key === "C3");
    expect(c3).toMatchObject({ state: "failed", problems: [{ code: "load_failed", field: null, message: "Customer group DOM is not set up" }] });
    const lines = (await records(h, "sales_order_lines")).filter((x) => x.state === "failed");
    expect(lines.map((x) => [x.old_key, x.problems[0].message]).sort()).toEqual([["SO2|1", "The order was not loaded"], ["SO2|2", "The order was not loaded"]]);
    // Each new company is made sure of once, and the lines of the failed order were never sent.
    expect(h.test.ensured).toBe(2);
    expect(h.test.companies).toEqual(["NORD", "SE"]);
    expect(h.test.starts.filter((s) => s.object === "sales_order_lines").flatMap((s) => s.keys)).toEqual(["SO1|1"]);
    expect((await h.store.objects(h.projectId)).find((o) => o.object === "customers")).toMatchObject({ loaded: 3, failed: 1 });
  });

  it("test run 2 after the fix: everything loads, the totals match, the project can be signed off", async () => {
    h.test.refuse.clear();
    const r = await run(h, "test");
    expect(r).toMatchObject({ status: "done", loaded: 14, failed: 0, message: null });
    expect((await h.store.totals(h.projectId, r.id)).map((t) => [t.metric, t.company, t.old_amount, t.new_amount]).sort()).toEqual([["customers", "NORD", 300.6, 300.6], ["customers", "SE", 50, 50]]);
    // Loading the same key again updated it: one record per key in the new system.
    expect([...h.test.records.keys()].filter((k) => k.startsWith("customers|")).sort()).toEqual(["customers|NORD|C1", "customers|NORD|C2", "customers|NORD|C3", "customers|SE|C1"]);
    await signOff(h, r);
  });

  it("a final load refuses when a fresh record waits, before anything reaches the live system", async () => {
    h.old.rows.customers?.SE.push(customer("C9", "DOM", "60D"));
    h.live.lists.payment_terms = ["N30"];
    const r = await run(h, "final");
    expect(r).toMatchObject({ kind: "final", status: "failed", loaded: 0, failed: 1, message: "1 record waits for a decision. Nothing was loaded into the live system" });
    expect(h.live.ensured).toBe(0);
    expect(h.live.starts).toEqual([]);
    expect((await h.project()).stage).toBe("signed_off");
    expect((await h.store.jobs(h.projectId, { status: ["queued", "leased"] })).length).toBe(0);
    await expect(planRun(h.store, { ...(await h.project()), stage: "testing" }, "final", null)).rejects.toBeInstanceOf(PlanError);
  });

  it("a change after sign-off sends the project back to testing; a run stopped in the middle loads nothing more", async () => {
    await decide(h, "60D", "N30");
    expect((await h.project()).stage).toBe("testing");
    const before = h.test.starts.length;
    await planRun(h.store, await h.project(), "test", null);
    await h.drive(() => h.test.starts.length >= before + 2);
    await stop(h);
    const sent = h.test.starts.length;
    await h.drive();
    h.clock.ms += 600_000;
    expect((await tick(h.deps, h.projectId, 60_000)).worked).toBe(0);
    expect(h.test.starts.length).toBe(sent);
    expect(await lastRun(h)).toMatchObject({ status: "stopped" });
    expect((await h.store.jobs(h.projectId, { status: ["queued", "leased"] })).length).toBe(0);
  });

  it("the final load: a 429 is waited out, a crash between two steps loses and doubles nothing, the stage becomes live", async () => {
    await signOff(h, await run(h, "test"));
    h.live.throttle.push(new OnlineError("Too many requests", 429, true));
    // The process dies right after the live system took the first batch of customers, before the ticket is saved.
    h.kill.when = () => h.live.starts.some((s) => s.object === "customers");
    const started = h.clock.ms;
    const r = await run(h, "final");
    expect(h.kill.when).toBeNull();
    expect(h.clock.ms - started).toBeGreaterThanOrEqual(15_000);
    expect(r).toMatchObject({ kind: "final", status: "done", loaded: 16, failed: 0 });
    expect((await h.project()).stage).toBe("live");

    // The batch whose answer was lost went out a second time with the same records; the same keys were updated.
    const customers = h.live.starts.filter((s) => s.object === "customers" && s.company === "NORD").map((s) => s.keys.join(","));
    expect(customers.length).toBe(3);
    expect(customers[1]).toBe(customers[0]);
    expect(new Set(customers.join(",").split(","))).toEqual(new Set(["C1", "C2", "C3"]));
    expect([...h.live.records.keys()].filter((k) => k.startsWith("customers|")).length).toBe(5);
    // The live system had no group EXP, so here it is loaded; the fresh customer C9 came with the reading of the final load.
    expect(h.live.records.has("customer_groups|NORD|EXP")).toBe(true);
    expect(h.live.records.has("customers|SE|C9")).toBe(true);
    expect((await h.store.totals(h.projectId, r.id)).map((t) => [t.company, t.old_amount, t.new_amount]).sort()).toEqual([["NORD", 300.6, 300.6], ["SE", 50, 50]]);
    expect(h.live.journal.length).toBe(4);
    expect(h.live.ensured).toBe(2);
    expect(await counts(h)).toEqual({ loaded: 16 });
    await expect(planRun(h.store, await h.project(), "test", null)).rejects.toMatchObject({ code: "closed" });
  });
});

describe("a final load that was stopped with a batch on its way", () => {
  async function stoppedAfterSending(lose: number) {
    const h = await bridgeProject();
    await planRead(h.store, await h.project());
    await h.drive();
    await decide(h, "30D", "N30");
    await signOff(h, await run(h, "test"));
    // The answer to the first batch of customer invoices is the one that gets lost.
    const fo = h.deps.targets.fo;
    const start = fo.start;
    let due = lose;
    fo.start = async (client, p) => {
      if (p.object === "customer_invoices" && due) { due = 0; h.live.loseAnswer = 1; }
      return start(client, p);
    };
    await planRun(h.store, await h.project(), "final", null);
    const sent = () => h.live.starts.filter((s) => s.object === "customer_invoices");
    // With the answer lost there is no ticket; otherwise the ticket is noted and not yet asked for.
    await h.drive(() => sent().length === 1);
    await stop(h);
    const first = sent()[0];
    const tag = (await lastRun(h)).tag;
    const r = await run(h, "final");
    expect(r).toMatchObject({ status: "done", failed: 0 });
    expect((await h.project()).stage).toBe("live");
    return { h, first, tag, again: sent().slice(1) };
  }

  it("refuses everything that would forget the batch until the final load is started again", async () => {
    const h = await bridgeProject();
    await planRead(h.store, await h.project());
    await h.drive();
    await decide(h, "30D", "N30");
    await signOff(h, await run(h, "test"));
    const keys = (await records(h, "customer_invoices")).map((r) => r.new_key as string);
    for (const k of keys) h.live.refuse.set(k, "Period is closed");
    await planRun(h.store, await h.project(), "final", null);
    await h.drive(() => h.live.starts.some((s) => s.object === "customer_invoices"));
    await stop(h);

    const api: ApiDeps = { store: h.store, userId: null, runner: h.deps, seal: (t) => t, unseal: (t) => t, audit: async () => {}, now: h.deps.now };
    const id = h.projectId;
    const body = (b: unknown) => new Request("https://x", { method: "POST", body: JSON.stringify(b) });
    const refused = { status: 409, message: expect.stringContaining("Start the final load again") };
    await expect(actions.read(api, id)).rejects.toMatchObject(refused);
    await expect(actions.check(api, id)).rejects.toMatchObject(refused);
    await expect(actions.startRun(api, id)).rejects.toMatchObject(refused);
    await expect(patchObject(api, id, "customers", body({ included: false }))).rejects.toMatchObject(refused);
    await expect(saveValues(api, id, body({ rows: [{ list: "payment_terms", old_value: "30D", new_value: "N60" }] }))).rejects.toMatchObject(refused);
    expect((await h.project()).stage).toBe("signed_off");

    // The way out: the final load finishes the old batch. An answer it had is not asked for again, whatever happens to the record later.
    await actions.final(api, id);
    await h.drive();
    expect((await lastRun(h)).status).toBe("gaps");
    expect(await unansweredBatches(h.store, id)).toEqual([]);
    const bad = (await records(h, "customer_invoices")).filter((r) => r.state === "failed");
    expect(bad.length).toBeGreaterThan(0);
    await h.store.updateRecords(id, bad.map((r) => ({ id: r.id, state: "ready" as const, problems: [] })));
    expect(await unansweredBatches(h.store, id)).toEqual([]);
  });

  it("asks for the ticket it has and sends those records no second time", async () => {
    const { h, first, again } = await stoppedAfterSending(0);
    expect(again.flatMap((s) => (s.company === first.company ? s.keys : [])).filter((k) => first.keys.includes(k))).toEqual([]);
    expect(h.live.journal.map((j) => `${j.company}|${j.key}`).sort()).toEqual([...new Set(h.live.journal.map((j) => `${j.company}|${j.key}`))].sort());
    expect(h.live.journal).toHaveLength(4);
    const totals = await h.store.totals(h.projectId, (await lastRun(h)).id);
    expect(totals.every((t) => t.old_amount === t.new_amount)).toBe(true);
  });

  it("without a ticket sends the same batch under the same tag, so the new system can see it is the same", async () => {
    const { first, tag, again } = await stoppedAfterSending(1);
    const repeat = again.filter((s) => s.company === first.company && s.keys.some((k) => first.keys.includes(k)));
    expect(repeat.map((s) => [s.tag, s.keys.join(",")])).toEqual([[tag, first.keys.join(",")]]);
  });
});

describe("cut off anywhere", () => {
  async function story(h: Harness): Promise<{ run: RunRow; records: string[]; journal: string[]; states: Record<string, number>; totals: unknown[] }> {
    await planRead(h.store, await h.project());
    await h.drive();
    await h.store.saveValues(h.projectId, [{ list: "payment_terms", old_value: "30D", new_value: "N30", origin: "user", used: 1 }]);
    await planCheck(h.store, await h.project());
    await h.drive();
    const r = await run(h, "test");
    return {
      run: r, records: [...h.test.records.keys()].sort(), journal: h.test.journal.map((j) => `${j.company}|${j.key}|${j.amount}`).sort(), states: await counts(h),
      totals: (await h.store.totals(h.projectId, r.id)).map((t) => [t.metric, t.company, t.old_amount, t.new_amount]).sort(),
    };
  }

  it("whichever step the process dies after, the end is the same as without a death (the new system can find a load it started)", async () => {
    const small = (): Promise<Harness> => bridgeProject({ finder: true, include: ["customer_groups", "customers", "customer_invoices"] });
    const clean = await small();
    const want = await story(clean);
    expect(want.run).toMatchObject({ status: "done", loaded: 9, failed: 0 });
    const steps = clean.kill.count;
    expect(steps).toBeGreaterThan(60);
    for (let at = 1; at <= steps; at += 1) {
      const h = await small();
      h.kill.when = () => h.kill.count === at;
      const got = await story(h);
      expect({ at, status: got.run.status, loaded: got.run.loaded }).toEqual({ at, status: "done", loaded: 9 });
      expect({ at, records: got.records, journal: got.journal, states: got.states, totals: got.totals }).toEqual({ at, records: want.records, journal: want.journal, states: want.states, totals: want.totals });
    }
  }, 120_000);

  it("a lost answer on a journal, with a new system that cannot find the load: the lines are there twice and the totals say so", async () => {
    const h = await bridgeProject();
    await planRead(h.store, await h.project());
    await h.drive();
    await decide(h, "30D", "N30");
    h.kill.when = () => h.test.starts.some((s) => s.object === "customer_invoices");
    const r = await run(h, "test");
    expect(r.status).toBe("done");
    // Which invoices were in the batch that went twice depends on their ids; the total of that company is too high by exactly that batch.
    const off = (await h.store.totals(h.projectId, r.id)).filter((t) => t.old_amount !== t.new_amount);
    expect(off.length).toBe(1);
    expect(off[0].new_amount ?? 0).toBeGreaterThan(off[0].old_amount ?? 0);
    const keys = h.test.starts.filter((s) => s.object === "customer_invoices").map((s) => `${s.company}|${s.keys}`);
    expect(keys.length - new Set(keys).size).toBe(1);
  });

  it("a lost answer of the new system itself (504) is retried with the same batch", async () => {
    const h = await bridgeProject({ finder: true });
    await planRead(h.store, await h.project());
    await h.drive();
    await decide(h, "30D", "N30");
    h.test.loseAnswer = 1;
    const r = await run(h, "test");
    expect(r).toMatchObject({ status: "done", loaded: 14 });
    expect(h.test.starts.length).toBe(new Set(h.test.starts.map((s) => `${s.object}|${s.company}|${s.keys}`)).size);
  });
});

describe("the bridge protocol", () => {
  it("acknowledges a chunk it has, refuses a gap, fails the job on an error from the old database, and hands a lapsed job out again from the start", async () => {
    const h = await bridgeProject();
    await planRead(h.store, await h.project());
    const p = await h.project();
    const first = await nextBridgeJob(h.deps, p);
    expect(first.job?.sql).toBe("companies");
    expect(await nextBridgeJob(h.deps, p)).toEqual({ job: null, wait: 3 });
    const id = first.job?.id ?? "";
    const chunk = (seq: number, rows: string[][], done: boolean) => ({ job: id, seq, columns: ["code", "name", "currency"], rows, done });
    expect(await acceptRows(h.deps, p, chunk(2, [["X", "X", "EUR"]], false))).toMatchObject({ ok: false });
    expect(await acceptRows(h.deps, p, chunk(1, [["NORDIC", "Nordic AS", "NOK"]], false))).toEqual({ ok: true });
    expect(await acceptRows(h.deps, p, chunk(1, [["OTHER", "Other", "EUR"]], false))).toEqual({ ok: true });
    expect((await h.store.companies(h.projectId)).map((c) => c.old_code)).toEqual(["NORDIC"]);

    // The bridge program went away; after the lease the job is handed out again and counts from 1.
    h.clock.ms += 301_000;
    const again = await nextBridgeJob(h.deps, p);
    expect(again.job?.id).toBe(id);
    expect(await acceptRows(h.deps, p, chunk(1, [["NORDIC", "Nordic AS", "NOK"], ["SE", "Sverige AB", "NOK"]], true))).toEqual({ ok: true });
    expect(await acceptRows(h.deps, p, chunk(1, [], true))).toEqual({ ok: true });

    const schema = await nextBridgeJob(h.deps, p);
    expect(schema.job?.sql).toBe("schema");
    await acceptRows(h.deps, p, { job: schema.job?.id ?? "", seq: 1, columns: [], rows: [], done: false, error: "Invalid object name 'DATAAREA'" });
    const jobs = await h.store.jobs(h.projectId);
    expect(jobs.map((j) => [j.kind, j.status, j.message])).toEqual([["companies", "done", null], ["schema", "failed", "Invalid object name 'DATAAREA'"]]);
    expect(await nextBridgeJob(h.deps, p)).toEqual({ job: null, wait: 20 });
  });

  it("drops the rows of a read the old database broke off, takes long numbers sent as text, and stops handing out a job that never arrives", async () => {
    const h = await bridgeProject({ include: ["customers", "customer_invoices"] });
    await planRead(h.store, await h.project());
    const p = await h.project();
    for (let i = 0; i < 3; i += 1) expect(await h.bridge()).toBe(true);
    const read = await nextBridgeJob(h.deps, p);
    expect(read.job?.sql).toBe("read customers NORDIC");
    const cols = ["ACCOUNTNUM", "NAME", "CUSTGROUP", "CURRENCY", "PAYMTERMID"];
    await acceptRows(h.deps, p, { job: read.job?.id ?? "", seq: 1, columns: cols, rows: [["C1", "One", "DOM", "NOK", "N30"]], done: false });
    expect((await records(h, "customers")).length).toBe(1);
    await acceptRows(h.deps, p, { job: read.job?.id ?? "", seq: 2, columns: [], rows: [], done: true, error: "Arithmetic overflow" });
    expect((await records(h, "customers")).length).toBe(0);
    expect((await h.store.jobs(h.projectId)).find((j) => j.id === read.job?.id)).toMatchObject({ status: "failed", message: "Arithmetic overflow" });

    await h.bridge();
    const inv = await nextBridgeJob(h.deps, p);
    expect(inv.job?.sql).toBe("read customer_invoices NORDIC");
    await acceptRows(h.deps, p, { job: inv.job?.id ?? "", seq: 1, columns: ["INVOICE", "ACCOUNTNUM", "TRANSDATE", "CURRENCY", "AMOUNTCUR", "AMOUNTMST"], rows: [["I1", "C1", "2026-11-30", "NOK", "1234567890123456.25", "1234567890123456.25"]], done: true });
    expect((await records(h, "customer_invoices"))[0].raw.AMOUNTMST).toBe("1234567890123456.25");

    // The next job is handed out and never answered, again and again.
    const lost = await nextBridgeJob(h.deps, p);
    for (let i = 0; i < 4; i += 1) {
      h.clock.ms += 301_000;
      expect((await nextBridgeJob(h.deps, p)).job?.id).toBe(lost.job?.id);
    }
    h.clock.ms += 301_000;
    expect((await nextBridgeJob(h.deps, p)).job?.id).not.toBe(lost.job?.id);
    expect((await h.store.jobs(h.projectId)).find((j) => j.id === lost.job?.id)).toMatchObject({ status: "failed", message: "The bridge program could not deliver the rows of this job in 5 attempts" });
  });
});

describe("an online old system", () => {
  const old = (): OldSystem => ({
    companies: [{ code: "A", name: "Alpha", currency: "EUR" }, { code: "B", name: "Beta", currency: "EUR" }, { code: "C", name: "Gamma", currency: "USD" }],
    rows: {
      customers: { A: [customer("1", "DOM", "N30"), customer("2", "DOM", "N30"), customer("3", "DOM", "N30")], B: [customer("1", "DOM", "N30")], C: [customer("7", "DOM", "N30")] },
      customer_invoices: { A: [invoice("I1", "1", 10), invoice("I2", "2", 20.5), invoice("I3", "3", 1)], B: [invoice("I1", "1", 5.25)], C: [invoice("I7", "7", 99)] },
    },
  });
  const online = (o: Partial<Parameters<typeof harness>[0]> = {}): Promise<Harness> =>
    harness({ source: "bc", target: "bc", access: "online", include: ["customers", "customer_invoices"], old: old(), ...o });

  it("reads page by page, waits while the export is prepared, retries a 429, merges two companies into one and skips a third", async () => {
    const h = await online({ online: { page: 2, waits: 2, fail: [new OnlineError("Too many requests", 429, true)] } });
    await planRead(h.store, await h.project());
    const started = h.clock.ms;
    await h.drive();
    expect(h.clock.ms - started).toBeGreaterThanOrEqual(15_000 + 20_000);
    expect((await records(h, "customers")).length).toBe(5);
    expect((await h.store.jobs(h.projectId)).every((j) => j.status === "done")).toBe(true);

    const maps = await h.store.companies(h.projectId);
    await h.store.saveCompanies(h.projectId, maps.map(({ id: _i, tenant_id: _t, project_id: _p, ...c }) => (c.old_code === "B" ? { ...c, mode: "merge" as const, new_code: "A", key_prefix: "B-" } : c.old_code === "C" ? { ...c, mode: "skip" as const } : c)));
    await planCheck(h.store, await h.project());
    await h.drive();
    const r = await run(h, "test");
    expect(r).toMatchObject({ status: "done", loaded: 8, failed: 0 });
    expect(h.test.ensured).toBe(1);
    expect(h.test.companies).toEqual(["A"]);
    expect(new Set(h.test.starts.map((s) => s.company))).toEqual(new Set(["A"]));
    expect([...h.test.records.keys()].sort()).toEqual(["customers|A|1", "customers|A|2", "customers|A|3", "customers|A|B-1"]);
    expect((await records(h, "customers")).filter((x) => x.old_company === "C").map((x) => x.state)).toEqual(["skipped"]);
    // Old side: A and B added up; the skipped company is left out.
    expect((await h.store.totals(h.projectId, r.id)).map((t) => [t.metric, t.company, t.old_amount, t.new_amount])).toEqual([["customers", "A", 36.75, 36.75]]);
    expect(h.test.journal.find((j) => j.key.includes("B-1"))).toBeTruthy();
  });

  it("a total the old system does not add up itself is the sum of the rows read, and no job asks for it", async () => {
    const h = await online({ online: { page: 2, waits: 0, fail: [], ownTotals: [] } });
    await planRead(h.store, await h.project());
    await h.drive();
    expect((await h.store.jobs(h.projectId)).some((j) => j.kind === "control")).toBe(false);
    expect((await h.store.totals(h.projectId, null)).map((t) => [t.company, t.old_amount]).sort()).toEqual([["A", 31.5], ["B", 5.25], ["C", 99]]);
    // The user points the amount at another column: the next check adds the rows up again.
    const fields = (await h.store.objects(h.projectId)).find((o) => o.object === "customer_invoices")?.fields ?? [];
    await h.store.saveObject(h.projectId, "customer_invoices", { fields: fields.map((f) => (f.field === "amount_lcy" ? { ...f, rule: "fixed" as const, fixed: "1" } : f)) });
    await planCheck(h.store, await h.project(), ["customer_invoices"]);
    await h.drive();
    expect((await h.store.totals(h.projectId, null)).map((t) => [t.company, t.old_amount]).sort()).toEqual([["A", 3], ["B", 1], ["C", 1]]);
  });

  it("an export that never gets ready fails the reading after an hour, without the cursor in the message", async () => {
    const h = await online({ include: ["customers"], old: { companies: [{ code: "A", name: "Alpha", currency: "EUR" }], rows: { customers: { A: [customer("1", "DOM", "N30")] } } }, online: { page: 2, waits: 1_000_000, fail: [] } });
    await planRead(h.store, await h.project());
    await h.drive();
    const failed = (await h.store.jobs(h.projectId)).filter((j) => j.status === "failed");
    expect(failed.map((j) => j.message)).toEqual(expect.arrayContaining(["The old system did not finish the export"]));
    expect(failed.every((j) => !j.message?.includes("wait"))).toBe(true);
  });

  it("gives up after six failed attempts in a row, and the run fails with the message of the new system", async () => {
    const h = await online();
    await planRead(h.store, await h.project());
    await h.drive();
    for (let i = 0; i < 6; i += 1) h.test.throttle.push(new OnlineError("Service unavailable", 503, true));
    const started = h.clock.ms;
    const r = await run(h, "test");
    expect(r).toMatchObject({ status: "failed", message: "Service unavailable" });
    expect(h.clock.ms - started).toBeGreaterThanOrEqual(15_000 * (1 + 2 + 4 + 8 + 16));
    expect(h.test.starts).toEqual([]);
    expect((await h.store.jobs(h.projectId, { status: ["queued", "leased"] })).length).toBe(0);
  });

  it("an error that is not worth retrying fails the run at once", async () => {
    const h = await online();
    await planRead(h.store, await h.project());
    await h.drive();
    h.test.throttle.push(new OnlineError("The entity does not exist", 400));
    const started = h.clock.ms;
    expect(await run(h, "test")).toMatchObject({ status: "failed", message: "The entity does not exist" });
    expect(h.clock.ms).toBe(started);
  });

  it("stops claiming work when little of the budget is left", async () => {
    const h = await online();
    await planRead(h.store, await h.project());
    const claim = h.store.claimJob.bind(h.store);
    const slow = { ...h.deps, store: new Proxy(h.store, { get: (t, p, r) => (p === "claimJob" ? (...a: Parameters<typeof claim>) => { h.clock.ms += 1000; return claim(...a); } : Reflect.get(t, p, r)) }) };
    expect((await tick(slow, h.projectId, 6000)).worked).toBe(3);
    expect((await tick(slow, h.projectId, 0)).worked).toBe(0);
    await h.drive();
    expect((await records(h, "customers")).length).toBe(5);
  });

  it("two ticks at once never do the same step twice", async () => {
    const h = await online();
    await planRead(h.store, await h.project());
    await Promise.all([tick(h.deps, h.projectId, 60_000), tick(h.deps, h.projectId, 60_000), tick(h.deps, h.projectId, 60_000)]);
    await h.drive();
    await Promise.all([planRun(h.store, await h.project(), "test", null).then(() => undefined), Promise.resolve()]);
    await Promise.all([h.drive(), tick(h.deps, h.projectId, 60_000)]);
    await h.drive();
    expect(await lastRun(h)).toMatchObject({ status: "done", loaded: 10 });
    expect(h.test.starts.length).toBe(new Set(h.test.starts.map((s) => `${s.object}|${s.company}|${s.keys}`)).size);
    await expect(planRun(h.store, await h.project(), "final", null)).rejects.toMatchObject({ code: "not_signed" });
  });

  it("a company copy takes one company and leaves the others out", async () => {
    const h = await online({ kind: "copy", options: { copy_company: "A" } });
    await h.store.saveCompanies(h.projectId, [{ old_code: "A", old_name: "A", old_currency: null, mode: "change", new_code: "A2", new_name: "Alpha two", new_currency: "EUR", key_prefix: "", restart_numbers: true }]);
    await planRead(h.store, await h.project());
    await h.drive();
    expect((await h.store.companies(h.projectId)).map((c) => [c.old_code, c.mode, c.new_code, c.old_name, c.old_currency])).toEqual([["A", "change", "A2", "Alpha", "EUR"], ["B", "skip", "B", "Beta", "EUR"], ["C", "skip", "C", "Gamma", "USD"]]);
    expect((await records(h, "customers")).map((r) => r.old_company)).toEqual(["A", "A", "A"]);
    expect(await run(h, "test")).toMatchObject({ status: "done", loaded: 6 });
    expect(h.test.companies).toEqual(["A2"]);
  });
});

describe("company proposals", () => {
  const full = { kind: "full" as const, options: {} };
  it("gives Finance & Operations codes of at most four characters that do not clash", () => {
    const found = [{ code: "NORD", name: "", currency: "NOK" }, { code: "NORDIC", name: "Nordic", currency: "NOK" }, { code: "NORDEN", name: "Norden", currency: null }, { code: "dat", name: "Demo", currency: "EUR" }];
    const rows = proposeCompanies({ ...full, target_type: "fo" }, [], found);
    expect(rows.map((r) => [r.old_code, r.mode, r.new_code])).toEqual([["NORD", "as_is", "NORD"], ["NORDIC", "change", "NOR1"], ["NORDEN", "change", "NOR2"], ["dat", "as_is", "dat"]]);
    expect(rows[0].old_name).toBe("NORD");
    expect(proposeCompanies({ ...full, target_type: "bc" }, [], found).every((r) => r.mode === "as_is")).toBe(true);
  });
  it("never touches a choice the user made", () => {
    const mine = { old_code: "NORDIC", old_name: "Old name", old_currency: "NOK", mode: "merge" as const, new_code: "SE", new_name: "", new_currency: null, key_prefix: "N-", restart_numbers: false };
    const rows = proposeCompanies({ ...full, target_type: "fo" }, [mine], [{ code: "NORDIC", name: "Nordic AS", currency: "NOK" }]);
    expect(rows).toEqual([{ ...mine, old_name: "Nordic AS" }]);
    expect(proposeCompanies({ ...full, target_type: "fo" }, rows, [{ code: "NORDIC", name: "Nordic AS", currency: "NOK" }])).toEqual([]);
  });
});
