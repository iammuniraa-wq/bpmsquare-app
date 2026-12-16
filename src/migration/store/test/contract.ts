import { describe, expect, it } from "vitest";
import type { CompanyMap, JobRow, NewJob, RecordRow, Store } from "../../contract";
import { refId } from "../../contract";

// One suite for both stores: what the Store contract promises, whichever store keeps the rows.

export type Clock = { set(iso: string): void; advance(ms: number): void; now(): Date };
export const makeClock = (start = "2026-12-16T10:00:00.000Z"): Clock => {
  let t = Date.parse(start);
  return { set: (iso) => { t = Date.parse(iso); }, advance: (ms) => { t += ms; }, now: () => new Date(t) };
};
export type Setup = { a: Store; b: Store; clock: Clock };

const proj = { kind: "full" as const, source_type: "ax2012" as const, target_type: "fo" as const, access: "bridge" as const, options: {}, created_by: null, cutover: "2026-12-31" };
export const company = (code: string, over: Partial<CompanyMap> = {}): CompanyMap => ({
  old_code: code, old_name: `Company ${code}`, old_currency: "EUR", mode: "as_is", new_code: code, new_name: `Company ${code}`, new_currency: "EUR", key_prefix: "", restart_numbers: true, ...over,
});
const job = (project_id: string, kind: NewJob["kind"], over: Partial<NewJob> = {}): NewJob => ({ project_id, kind, worker: "server", ...over });
const rawRows = (n: number, company = "NOR", prefix = "C") => Array.from({ length: n }, (_, i) => ({ old_company: company, old_key: `${prefix}${String(i).padStart(5, "0")}`, title: `Customer ${i}`, raw: { ACCOUNTNUM: `${prefix}${i}`, NAME: `Name ${i}` } }));
const NONE = "00000000-0000-0000-0000-000000000000";

export function contractSuite(name: string, setup: () => Promise<Setup>): void {
  describe(`Store contract: ${name}`, () => {
    describe("projects", () => {
      it("numbers projects per workspace, newest first, and keeps workspaces apart", async () => {
        const { a, b, clock } = await setup();
        const p1 = await a.createProject({ ...proj, name: "One" });
        clock.advance(1000);
        const p2 = await a.createProject({ ...proj, name: "Two", cutover: null, options: { copy_company: "NOR" } });
        const q1 = await b.createProject({ ...proj, name: "Other" });
        expect([p1.ref, p2.ref, q1.ref]).toEqual(["MIG-0001", "MIG-0002", "MIG-0001"]);
        expect(p1).toMatchObject({ tenant_id: a.tenantId, stage: "setup", cutover: "2026-12-31", signed_off_by: null });
        expect(p2.options).toEqual({ copy_company: "NOR" });
        expect((await a.projects()).map((p) => p.ref)).toEqual(["MIG-0002", "MIG-0001"]);
        expect((await b.projects()).map((p) => p.name)).toEqual(["Other"]);
        expect(await a.project(p1.id)).toMatchObject({ name: "One" });
        expect(await a.project(NONE)).toBeNull();
      });
      it("updates and deletes with everything below it", async () => {
        const { a, clock } = await setup();
        const p = await a.createProject({ ...proj, name: "One" });
        clock.advance(5000);
        await a.updateProject(p.id, { name: "Renamed", stage: "testing", signed_off_by: null });
        const got = await a.project(p.id);
        expect(got).toMatchObject({ name: "Renamed", stage: "testing", ref: p.ref });
        expect(got?.updated_at).not.toBe(p.updated_at);
        await a.saveCompanies(p.id, [company("NOR")]);
        await a.putRaw(p.id, "customers", rawRows(3));
        await a.addJobs([job(p.id, "companies")]);
        await a.deleteProject(p.id);
        expect(await a.project(p.id)).toBeNull();
        expect(await a.companies(p.id)).toEqual([]);
        expect(await a.records(p.id, { object: "customers", limit: 10 })).toEqual([]);
        expect(await a.jobs(p.id)).toEqual([]);
      });
      it("refuses another workspace's project everywhere", async () => {
        const { a, b } = await setup();
        const p = await a.createProject({ ...proj, name: "Mine" });
        await a.saveCompanies(p.id, [company("NOR")]);
        await a.putRaw(p.id, "customers", rawRows(2));
        await a.addJobs([job(p.id, "companies")]);
        expect(await b.project(p.id)).toBeNull();
        await b.updateProject(p.id, { name: "Stolen" });
        await b.deleteProject(p.id);
        expect((await a.project(p.id))?.name).toBe("Mine");
        expect(await b.companies(p.id)).toEqual([]);
        expect(await b.records(p.id, { object: "customers", limit: 10 })).toEqual([]);
        expect(await b.jobs(p.id)).toEqual([]);
        expect(await b.claimJob(p.id, "server", 60)).toBeNull();
        expect(await b.projectsWithWork()).toEqual([]);
        await expect(b.saveCompanies(p.id, [company("X")])).rejects.toBeTruthy();
        await expect(b.saveSystem(p.id, "source", { status: "ok" })).rejects.toBeTruthy();
        await expect(b.putRaw(p.id, "customers", rawRows(1, "X"))).rejects.toBeTruthy();
        await expect(b.createRun(p.id, { kind: "test", started_by: null })).rejects.toBeTruthy();
        await expect(b.addJobs([job(p.id, "check")])).rejects.toBeTruthy();
        await expect(b.createBridge(p.id, "h-stolen")).rejects.toBeTruthy();
        expect((await a.companies(p.id)).map((c) => c.old_code)).toEqual(["NOR"]);
        expect(await a.jobs(p.id)).toHaveLength(1);
      });
    });

    describe("set-up rows", () => {
      it("keeps one row per system role and builds it from the patch", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "S" });
        await a.saveSystem(p.id, "source", { config: { url: "sql01" }, status: "new" });
        await a.saveSystem(p.id, "target_test", { config: { url: "https://x.operations.dynamics.com", client_id: "c" }, secrets: "sealed-secret" });
        await a.saveSystem(p.id, "target_test", { status: "ok", message: "fine", checked_at: "2026-12-16T10:00:00.000Z", info: { companies: [{ code: "DAT", name: "Demo", currency: "EUR" }] } });
        const rows = await a.systems(p.id);
        expect(rows.map((r) => r.role)).toEqual(["source", "target_test"]);
        expect(rows[0]).toMatchObject({ product: "ax2012", config: { url: "sql01" }, secrets: null });
        expect(rows[1]).toMatchObject({ product: "fo", secrets: "sealed-secret", status: "ok", message: "fine", config: { client_id: "c" } });
        expect(rows[1].info.companies?.[0].code).toBe("DAT");
      });
      it("creates one active bridge and revokes the one before", async () => {
        const { a, clock } = await setup();
        const p = await a.createProject({ ...proj, name: "B" });
        expect(await a.bridge(p.id)).toBeNull();
        const b1 = await a.createBridge(p.id, "hash-1");
        clock.advance(1000);
        const b2 = await a.createBridge(p.id, "hash-2");
        expect((await a.bridge(p.id))?.id).toBe(b2.id);
        await a.updateBridge(b2.id, { last_seen_at: "2026-12-16T10:05:00.000Z", version: "1.0", machine: "SRV01", schema: { CUSTTABLE: ["ACCOUNTNUM"] } });
        expect(await a.bridge(p.id)).toMatchObject({ version: "1.0", machine: "SRV01", schema: { CUSTTABLE: ["ACCOUNTNUM"] }, revoked_at: null });
        await a.updateBridge(b2.id, { revoked_at: "2026-12-16T11:00:00.000Z" });
        expect(await a.bridge(p.id)).toBeNull();
        expect(b1.id).not.toBe(b2.id);
        await expect(a.createBridge(p.id, "hash-2")).rejects.toBeTruthy();
      });
      it("replaces companies by old code", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "C" });
        await a.saveCompanies(p.id, [company("NOR"), company("SWE", { mode: "skip" }), company("NOR", { mode: "change", new_code: "NO", key_prefix: "N" })]);
        await a.saveCompanies(p.id, [company("SWE", { mode: "merge", new_code: "NO", old_currency: null, restart_numbers: false })]);
        const rows = await a.companies(p.id);
        expect(rows.map((r) => [r.old_code, r.mode, r.new_code])).toEqual([["NOR", "change", "NO"], ["SWE", "merge", "NO"]]);
        expect(rows[0].key_prefix).toBe("N");
        expect(rows[1]).toMatchObject({ old_currency: null, restart_numbers: false });
      });
      it("saves object settings as a patch", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "O" });
        await a.saveObject(p.id, "customers", { included: false });
        await a.saveObject(p.id, "customers", { columns: ["ACCOUNTNUM"], total: 5, ready: 3, waiting: 1, loaded: 1, failed: 0, read_at: "2026-12-16T10:00:00.000Z", fields: [{ field: "name", source: "NAME", rule: "as_is" }] });
        await a.saveObject(p.id, "vendors", { total: 2 });
        const rows = await a.objects(p.id);
        expect(rows.map((r) => r.object)).toEqual(["customers", "vendors"]);
        expect(rows[0]).toMatchObject({ included: false, columns: ["ACCOUNTNUM"], total: 5, ready: 3, waiting: 1, loaded: 1, fields: [{ field: "name", source: "NAME", rule: "as_is" }] });
        expect(rows[1]).toMatchObject({ included: true, total: 2, columns: [], fields: [] });
      });
      it("replaces values by list and old value, and target values per list", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "V" });
        await a.saveValues(p.id, [
          { list: "currency", old_value: "NOK", new_value: null, origin: "auto", used: 4 },
          { list: "country", old_value: "NO", new_value: "NOR", origin: "auto", used: 1 },
          { list: "currency", old_value: "NOK", new_value: "NOK", origin: "auto", used: 5 },
        ]);
        await a.saveValues(p.id, [{ list: "currency", old_value: "NOK", new_value: "NOK2", origin: "user", used: 5 }]);
        expect((await a.values(p.id)).map((v) => [v.list, v.old_value, v.new_value, v.origin, v.used])).toEqual([["country", "NO", "NOR", "auto", 1], ["currency", "NOK", "NOK2", "user", 5]]);
        expect(await a.values(p.id, "currency")).toHaveLength(1);
        await a.replaceTargetValues(p.id, "currency", [{ value: "EUR", label: "Euro" }, { value: "USD", label: "Dollar" }, { value: "EUR", label: "Euro again" }]);
        await a.replaceTargetValues(p.id, "country", [{ value: "NO", label: "Norway" }]);
        await a.replaceTargetValues(p.id, "currency", [{ value: "GBP", label: "Pound" }]);
        expect((await a.targetValues(p.id)).map((v) => [v.list, v.value, v.label])).toEqual([["country", "NO", "Norway"], ["currency", "GBP", "Pound"]]);
        expect(await a.targetValues(p.id, "country")).toHaveLength(1);
        await a.replaceTargetValues(p.id, "currency", []);
        expect(await a.targetValues(p.id, "currency")).toEqual([]);
      });
    });

    describe("records", () => {
      it("keeps more than 1,000 rows, pages them in id order and gives the same raw back", { timeout: 120_000 }, async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "R" });
        const rows = rawRows(2600);
        rows[7].raw = { ACCOUNTNUM: "C7", NAME: "Åse \"Ltd\" & Co", BALANCE: 12.5, ACTIVE: true, NOTE: null } as never;
        await a.putRaw(p.id, "customers", rows);
        await a.putRaw(p.id, "vendors", rawRows(5, "NOR", "V"));
        const all = await a.records(p.id, { object: "customers", limit: 5000 });
        expect(all).toHaveLength(2600);
        expect([...all].sort((x, y) => (x.id < y.id ? -1 : 1)).map((r) => r.id)).toEqual(all.map((r) => r.id));
        expect(all.find((r) => r.old_key === "C00007")?.raw).toEqual({ ACCOUNTNUM: "C7", NAME: "Åse \"Ltd\" & Co", BALANCE: 12.5, ACTIVE: true, NOTE: null });
        expect(all[0]).toMatchObject({ state: "read", data: null, problems: [], new_key: null, loaded_run: null, tenant_id: a.tenantId });
        const seen: string[] = [];
        let after: string | null = null;
        for (;;) {
          const page: RecordRow[] = await a.records(p.id, { object: "customers", limit: 700, after });
          seen.push(...page.map((r) => r.id));
          if (page.length < 700) break;
          after = page[page.length - 1].id;
        }
        expect(seen).toEqual(all.map((r) => r.id));
        expect(await a.records(p.id, { object: "customers", limit: 0 })).toEqual([]);
        expect((await a.countRecords(p.id, "customers")).read).toBe(2600);
        expect((await a.countRecords(p.id, "vendors")).read).toBe(5);
      });
      it("replaces a row read again, resets it and filters", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "R" });
        await a.putRaw(p.id, "customers", [
          { old_company: "NOR", old_key: "C1", title: "Acme AS", raw: { N: "Acme" } },
          { old_company: "SWE", old_key: "C1", title: "Volvo AB", raw: { N: "Volvo" } },
          { old_company: "NOR", old_key: "C2", title: "Beta_Co", raw: { N: "Beta" } },
          { old_company: "NOR", old_key: "C2", title: "Beta Co", raw: { N: "Beta2" } },
        ]);
        const first = (await a.records(p.id, { object: "customers", limit: 10, old_company: "NOR" }))[0];
        await a.updateRecords(p.id, [{ id: first.id, state: "failed", new_company: "NO", new_key: "N-C1", data: { name: "Acme" }, problems: [{ code: "load_failed", field: null, message: "no" }], loaded_run: "11111111-1111-1111-1111-111111111111" }]);
        await a.putRaw(p.id, "customers", [{ old_company: first.old_company, old_key: first.old_key, title: "Acme again", raw: { N: "Acme2" } }]);
        const again = await a.recordsByIds(p.id, [first.id]);
        expect(again).toHaveLength(1);
        expect(again[0]).toMatchObject({ id: first.id, title: "Acme again", raw: { N: "Acme2" }, state: "read", data: null, problems: [], new_company: null, new_key: null });
        expect(await a.records(p.id, { object: "customers", limit: 10 })).toHaveLength(3);
        expect(await a.records(p.id, { object: "customers", limit: 10, old_company: "SWE" })).toHaveLength(1);
        expect(await a.records(p.id, { object: "customers", limit: 10, search: "volv" })).toHaveLength(1);
        expect(await a.records(p.id, { object: "customers", limit: 10, search: "c2" })).toHaveLength(1);
        expect(await a.records(p.id, { object: "customers", limit: 10, search: "a,b)(*%\\\"" })).toEqual([]);
        expect(await a.records(p.id, { object: "customers", limit: 10, states: ["failed"] })).toEqual([]);
        await a.clearRaw(p.id, "customers", "NOR");
        expect((await a.records(p.id, { object: "customers", limit: 10 })).map((r) => r.old_company)).toEqual(["SWE"]);
      });
      it("updates records with different and with equal patches, and counts by state", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "U" });
        await a.putRaw(p.id, "customers", rawRows(450));
        const all = await a.records(p.id, { object: "customers", limit: 1000 });
        const run = "22222222-2222-2222-2222-222222222222";
        await a.updateRecords(p.id, [
          ...all.slice(0, 300).map((r, i) => ({ id: r.id, state: "ready" as const, new_company: "NO", new_key: `N-${r.old_key}`, data: { name: `n${i}` }, title: `T${i}` })),
          ...all.slice(300, 430).map((r) => ({ id: r.id, state: "loaded" as const, loaded_run: run })),
          { id: all[430].id, state: "waiting" as const, problems: [{ code: "no_value" as const, field: "group", list: "customer_group" as const, value: "X", message: "X has no new value" }] },
          { id: all[430].id, state: "waiting" as const, title: "Merged patch" },
          { id: all[431].id, state: "skipped" as const },
          { id: NONE, state: "failed" as const },
          { id: all[432].id },
        ]);
        expect(await a.countRecords(p.id, "customers")).toEqual({ read: 18, ready: 300, waiting: 1, loaded: 130, failed: 0, skipped: 1 });
        const ready = await a.recordsByIds(p.id, [all[2].id]);
        expect(ready[0]).toMatchObject({ state: "ready", new_company: "NO", new_key: `N-${all[2].old_key}`, data: { name: "n2" }, title: "T2" });
        const waiting = await a.recordsByIds(p.id, [all[430].id]);
        expect(waiting[0]).toMatchObject({ title: "Merged patch", problems: [{ code: "no_value", list: "customer_group" }] });
        expect((await a.recordsByIds(p.id, [all[310].id]))[0].loaded_run).toBe(run);
        await a.updateRecords(p.id, [{ id: all[2].id, data: null }]);
        expect((await a.recordsByIds(p.id, [all[2].id]))[0].data).toBeNull();
        expect(await a.records(p.id, { object: "customers", limit: 1000, states: ["ready", "loaded"], new_company: "NO" })).toHaveLength(300);
      });
      it("finds records by id in any number and keeps the order asked", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "I" });
        await a.putRaw(p.id, "customers", rawRows(450));
        const all = await a.records(p.id, { object: "customers", limit: 1000 });
        const ids = all.map((r) => r.id).reverse();
        const got = await a.recordsByIds(p.id, [...ids, NONE]);
        expect(got.map((r) => r.id)).toEqual(ids);
        expect(await a.recordsByIds(p.id, [])).toEqual([]);
      });
      it("looks up the new key of referenced records", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "L" });
        const blank = (old_company: string, old_key: string) => ({ old_company, old_key, title: "", raw: {} });
        await a.putRaw(p.id, "customers", [blank("NOR", "C1"), blank("NOR", "C2"), blank("NOR", "C3"), blank("NOR", "C4"), blank("SWE", "C1"), blank("NOR", "Q\"1"), blank("NOR", "A,(B)")]);
        const byKey = new Map((await a.records(p.id, { object: "customers", limit: 100 })).map((r) => [`${r.old_company}/${r.old_key}`, r.id]));
        await a.updateRecords(p.id, [
          { id: byKey.get("NOR/C2") as string, state: "ready", new_key: "N-C2" },
          { id: byKey.get("NOR/C3") as string, state: "skipped", new_key: "N-C3" },
          { id: byKey.get("NOR/C4") as string, state: "waiting", new_key: null },
          { id: byKey.get("SWE/C1") as string, state: "loaded", new_key: "S-C1" },
          { id: byKey.get("NOR/A,(B)") as string, state: "ready", new_key: "N-AB" },
        ]);
        const ref = (company: string, key: string, object: "customers" | "vendors" = "customers") => ({ object, company, key });
        const got = await a.lookupRefs(p.id, [ref("NOR", "C1"), ref("NOR", "C2"), ref("NOR", "C3"), ref("NOR", "C4"), ref("NOR", "C9"), ref("SWE", "C1"), ref("NOR", "C1", "vendors"), ref("NOR", "Q\"1"), ref("NOR", "A,(B)")]);
        expect(Object.fromEntries(got)).toEqual({
          [refId(ref("NOR", "C1"))]: "C1", [refId(ref("NOR", "C2"))]: "N-C2", [refId(ref("SWE", "C1"))]: "S-C1", [refId(ref("NOR", "Q\"1"))]: "Q\"1", [refId(ref("NOR", "A,(B)"))]: "N-AB",
        });
        const many = Array.from({ length: 450 }, (_, i) => ref("NOR", `K${i}`));
        expect((await a.lookupRefs(p.id, many)).size).toBe(0);
        expect((await a.lookupRefs(p.id, [])).size).toBe(0);
      });
    });

    describe("runs and totals", () => {
      it("numbers runs, tags them and allows only one running run", async () => {
        const { a, b } = await setup();
        const p = await a.createProject({ ...proj, name: "Run" });
        const q = await b.createProject({ ...proj, name: "Other" });
        const r1 = await a.createRun(p.id, { kind: "test", started_by: null });
        expect(r1).toMatchObject({ no: 1, tag: "MIG-0001-T1", status: "running", loaded: 0, failed: 0, finished_at: null, tenant_id: a.tenantId });
        await expect(a.createRun(p.id, { kind: "test", started_by: null })).rejects.toMatchObject({ code: "running" });
        expect(await b.createRun(q.id, { kind: "test", started_by: null })).toMatchObject({ no: 1, tag: "MIG-0001-T1" });
        await a.updateRun(r1.id, { status: "gaps", finished_at: "2026-12-16T11:00:00.000Z", loaded: 90, failed: 10, message: "10 not loaded" });
        const r2 = await a.createRun(p.id, { kind: "final", started_by: null });
        expect(r2).toMatchObject({ no: 2, tag: "MIG-0001-F2" });
        await a.updateRun(r2.id, { status: "stopped" });
        const r3 = await a.createRun(p.id, { kind: "test", started_by: null });
        expect(r3.no).toBe(3);
        expect((await a.runs(p.id)).map((r) => [r.no, r.status])).toEqual([[1, "gaps"], [2, "stopped"], [3, "running"]]);
        expect((await a.runs(p.id))[0]).toMatchObject({ loaded: 90, failed: 10, message: "10 not loaded" });
      });
      it("lets only one of two simultaneous runs start", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "Race" });
        const res = await Promise.allSettled([a.createRun(p.id, { kind: "test", started_by: null }), a.createRun(p.id, { kind: "test", started_by: null })]);
        expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        const lost = res.find((r) => r.status === "rejected") as PromiseRejectedResult;
        expect(lost.reason).toMatchObject({ code: "running" });
        expect(await a.runs(p.id)).toHaveLength(1);
      });
      it("keeps totals as numbers and replaces them per run, metric and company", async () => {
        const { a, b } = await setup();
        const p = await a.createProject({ ...proj, name: "Tot" });
        const run = await a.createRun(p.id, { kind: "test", started_by: null });
        await a.saveTotals(p.id, null, [
          { metric: "debit", company: "NOR", old_amount: 1234.5, new_amount: null },
          { metric: "credit", company: "NOR", old_amount: 1234.5, new_amount: null },
          { metric: "debit", company: "SWE", old_amount: 10, new_amount: null },
          { metric: "debit", company: "SWE", old_amount: 11, new_amount: null },
        ]);
        await a.saveTotals(p.id, run.id, [{ metric: "debit", company: "NO", old_amount: 1234.5, new_amount: 1234.5 }, { metric: "stock", company: "NO", old_amount: null, new_amount: 0 }]);
        await a.saveTotals(p.id, null, [{ metric: "debit", company: "NOR", old_amount: 2000.25, new_amount: null }]);
        const control = await a.totals(p.id, null);
        expect(control.map((t) => [t.metric, t.company, t.old_amount, t.new_amount, t.run_id])).toEqual([
          ["credit", "NOR", 1234.5, null, null], ["debit", "NOR", 2000.25, null, null], ["debit", "SWE", 11, null, null],
        ]);
        expect(typeof control[0].old_amount).toBe("number");
        await a.saveTotals(p.id, run.id, [{ metric: "debit", company: "NO", old_amount: 1234.5, new_amount: 1200 }]);
        const forRun = await a.totals(p.id, run.id);
        expect(forRun.map((t) => [t.metric, t.new_amount, t.old_amount])).toEqual([["debit", 1200, 1234.5], ["stock", 0, null]]);
        const q = await b.createProject({ ...proj, name: "Other" });
        const foreignRun = await b.createRun(q.id, { kind: "test", started_by: null });
        await expect(a.saveTotals(p.id, foreignRun.id, [{ metric: "debit", company: "NO", old_amount: 1, new_amount: 1 }])).rejects.toBeTruthy();
        expect(await b.totals(p.id, null)).toEqual([]);
      });
    });

    describe("jobs", () => {
      it("queues jobs in order and filters them", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "J" });
        const run = await a.createRun(p.id, { kind: "test", started_by: null });
        await a.addJobs([
          job(p.id, "companies", { worker: "bridge" }), job(p.id, "read", { object: "customers", company: "NOR", worker: "bridge", state: { cursor: null, rows: 0 } }),
          job(p.id, "check", { object: "customers" }), job(p.id, "totals", { run_id: run.id, company: "NO" }), job(p.id, "control", { metric: "debit", company: "NOR", worker: "bridge" }),
        ]);
        const all = await a.jobs(p.id);
        expect(all.map((j) => j.kind)).toEqual(["companies", "read", "check", "totals", "control"]);
        expect(all.map((j) => j.seq)).toEqual([...all.map((j) => j.seq)].sort((x, y) => x - y));
        expect(new Set(all.map((j) => j.seq)).size).toBe(5);
        expect(all[1]).toMatchObject({ object: "customers", company: "NOR", metric: null, run_id: null, status: "queued", attempts: 0, state: { cursor: null, rows: 0 }, message: null });
        expect(all[4]).toMatchObject({ metric: "debit" });
        expect((await a.jobs(p.id, { run_id: run.id })).map((j) => j.kind)).toEqual(["totals"]);
        expect((await a.jobs(p.id, { run_id: null })).map((j) => j.kind)).toEqual(["companies", "read", "check", "control"]);
        expect(await a.jobs(p.id, { status: ["leased"] })).toEqual([]);
        expect(await a.projectsWithWork()).toEqual([p.id]);
      });
      it("adds many jobs at once", { timeout: 60_000 }, async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "J" });
        await a.addJobs(Array.from({ length: 1200 }, (_, i) => job(p.id, "load", { company: `C${i}` })));
        const all = await a.jobs(p.id);
        expect(all).toHaveLength(1200);
        expect(all.map((j) => j.company)).toEqual(Array.from({ length: 1200 }, (_, i) => `C${i}`));
      });
      it("hands out the first unfinished job, to its own worker, once, and again after the lease", async () => {
        const { a, clock } = await setup();
        const p = await a.createProject({ ...proj, name: "C" });
        await a.addJobs([job(p.id, "companies", { worker: "bridge" }), job(p.id, "read", { object: "customers", company: "NOR" }), job(p.id, "check", { object: "customers" })]);
        expect(await a.claimJob(p.id, "server", 60)).toBeNull();
        const j1 = (await a.claimJob(p.id, "bridge", 60)) as JobRow;
        expect(j1).toMatchObject({ kind: "companies", status: "leased", attempts: 1, worker: "bridge" });
        expect(j1.not_before).toBe(new Date(clock.now().getTime() + 60_000).toISOString());
        expect(await a.claimJob(p.id, "bridge", 60)).toBeNull();
        clock.advance(59_000);
        expect(await a.claimJob(p.id, "bridge", 60)).toBeNull();
        clock.advance(2_000);
        expect(await a.claimJob(p.id, "server", 60)).toBeNull();
        const again = (await a.claimJob(p.id, "bridge", 60)) as JobRow;
        expect(again).toMatchObject({ id: j1.id, attempts: 2 });
        await a.finishJob(j1.id, { status: "done", state: { rows: 3 }, message: "3 companies" });
        expect((await a.jobs(p.id, { status: ["done"] }))[0]).toMatchObject({ id: j1.id, state: { rows: 3 }, message: "3 companies" });
        expect(await a.claimJob(p.id, "bridge", 60)).toBeNull();
        const j2 = (await a.claimJob(p.id, "server", 30)) as JobRow;
        expect(j2.kind).toBe("read");
        await a.finishJob(j2.id, { status: "queued", not_before: new Date(clock.now().getTime() + 15_000).toISOString(), message: "busy", state: { cursor: "c1" } });
        expect(await a.claimJob(p.id, "server", 30)).toBeNull();
        clock.advance(16_000);
        const j2b = (await a.claimJob(p.id, "server", 30)) as JobRow;
        expect(j2b).toMatchObject({ id: j2.id, attempts: 2, state: { cursor: "c1" }, message: "busy" });
        await a.finishJob(j2.id, { status: "queued" });
        expect(((await a.claimJob(p.id, "server", 30)) as JobRow).id).toBe(j2.id);
        await a.finishJob(j2.id, { status: "done" });
        expect((await a.claimJob(p.id, "server", 30))?.kind).toBe("check");
      });
      it("lets a poll that is not due hold back every later job", async () => {
        const { a, clock } = await setup();
        const p = await a.createProject({ ...proj, name: "P" });
        const later = new Date(clock.now().getTime() + 10_000).toISOString();
        await a.addJobs([job(p.id, "poll", { not_before: later, state: { ticket: "t1" } }), job(p.id, "load", { object: "customers" })]);
        expect(await a.claimJob(p.id, "server", 30)).toBeNull();
        clock.advance(10_000);
        expect((await a.claimJob(p.id, "server", 30))?.kind).toBe("poll");
      });
      it("gives a job to only one of several ticks that ask at the same moment", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "Two" });
        await a.addJobs([job(p.id, "check", { object: "customers" })]);
        const got = await Promise.all([a.claimJob(p.id, "server", 60), a.claimJob(p.id, "server", 60), a.claimJob(p.id, "server", 60)]);
        expect(got.filter(Boolean)).toHaveLength(1);
        expect((await a.jobs(p.id))[0]).toMatchObject({ status: "leased", attempts: 1 });
      });
      it("stops jobs of a project or of one run, and a stopped job stays stopped", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "S" });
        const run = await a.createRun(p.id, { kind: "test", started_by: null });
        await a.addJobs([job(p.id, "check", { object: "customers" }), job(p.id, "load", { run_id: run.id }), job(p.id, "finish", { run_id: run.id })]);
        const first = (await a.claimJob(p.id, "server", 60)) as JobRow;
        await a.finishJob(first.id, { status: "done" });
        const second = (await a.claimJob(p.id, "server", 60)) as JobRow;
        await a.stopJobs(p.id, run.id);
        await a.finishJob(second.id, { status: "queued" });
        await a.finishJob(second.id, { status: "done" });
        expect((await a.jobs(p.id)).map((j) => j.status)).toEqual(["done", "stopped", "stopped"]);
        expect(await a.claimJob(p.id, "server", 60)).toBeNull();
        expect(await a.projectsWithWork()).toEqual([]);
        await a.addJobs([job(p.id, "check"), job(p.id, "check", { run_id: run.id })]);
        await a.stopJobs(p.id, null);
        expect((await a.jobs(p.id, { status: ["queued"] })).map((j) => j.run_id)).toEqual([run.id]);
        await a.stopJobs(p.id);
        expect(await a.jobs(p.id, { status: ["queued", "leased"] })).toEqual([]);
      });
      it("lists a project once when it has server work, and not for bridge work", async () => {
        const { a } = await setup();
        const p1 = await a.createProject({ ...proj, name: "1" });
        const p2 = await a.createProject({ ...proj, name: "2" });
        const p3 = await a.createProject({ ...proj, name: "3" });
        await a.addJobs([job(p1.id, "check"), job(p1.id, "check"), job(p2.id, "companies", { worker: "bridge" }), job(p3.id, "check")]);
        const leased = (await a.claimJob(p3.id, "server", 60)) as JobRow;
        expect((await a.projectsWithWork()).sort()).toEqual([p1.id, p3.id].sort());
        await a.finishJob(leased.id, { status: "failed", message: "x" });
        expect(await a.projectsWithWork()).toEqual([p1.id]);
      });
    });

    describe("clear", () => {
      it("removes rows, values, secrets and the bridge, and keeps the project, runs and totals", async () => {
        const { a } = await setup();
        const p = await a.createProject({ ...proj, name: "Clear" });
        await a.saveSystem(p.id, "source", { secrets: "sealed", config: { url: "x" } });
        await a.createBridge(p.id, "hash-c");
        await a.saveCompanies(p.id, [company("NOR")]);
        await a.saveObject(p.id, "customers", { total: 5, ready: 5, columns: ["A"], included: true });
        await a.putRaw(p.id, "customers", rawRows(5));
        await a.saveValues(p.id, [{ list: "currency", old_value: "NOK", new_value: "NOK", origin: "auto", used: 1 }]);
        await a.replaceTargetValues(p.id, "currency", [{ value: "EUR", label: "Euro" }]);
        const run = await a.createRun(p.id, { kind: "test", started_by: null });
        await a.saveTotals(p.id, run.id, [{ metric: "debit", company: "NO", old_amount: 1, new_amount: 1 }]);
        await a.addJobs([job(p.id, "check")]);
        await a.clearData(p.id);
        expect(await a.records(p.id, { object: "customers", limit: 10 })).toEqual([]);
        expect(await a.values(p.id)).toEqual([]);
        expect(await a.targetValues(p.id)).toEqual([]);
        expect(await a.bridge(p.id)).toBeNull();
        expect((await a.systems(p.id))[0]).toMatchObject({ secrets: null, config: { url: "x" } });
        expect((await a.objects(p.id))[0]).toMatchObject({ total: 0, ready: 0, columns: [], included: true });
        expect(await a.jobs(p.id, { status: ["queued", "leased"] })).toEqual([]);
        expect(await a.project(p.id)).not.toBeNull();
        expect(await a.runs(p.id)).toHaveLength(1);
        expect(await a.totals(p.id, run.id)).toHaveLength(1);
        expect(await a.companies(p.id)).toHaveLength(1);
      });
    });
  });
}
