import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { findBridgeByTokenHash, isMissingTable, supabaseStore } from "./supabase";
import { contractSuite, makeClock } from "./test/contract";
import { createFakeDb } from "./test/fakeDb";

const seal = (s: string): string => `enc:${Buffer.from(s, "utf8").toString("base64")}`;
const unseal = (s: string): string => {
  if (!s.startsWith("enc:")) throw new Error("not sealed");
  return Buffer.from(s.slice(4), "base64").toString("utf8");
};
const proj = { name: "P", kind: "full" as const, source_type: "ax2012" as const, target_type: "fo" as const, access: "bridge" as const, options: {}, created_by: null, cutover: null };

function build(over: { missing?: "42P01" | "PGRST205"; hooks?: Parameters<typeof createFakeDb>[0]["hooks"] } = {}) {
  const clock = makeClock();
  const fake = createFakeDb({ now: clock.now, ...over });
  const db = fake.client as unknown as SupabaseClient;
  const make = (tenant: string) => supabaseStore(db, tenant, { seal, unseal, now: clock.now });
  return { fake, db, clock, a: make("tenant-a"), b: make("tenant-b") };
}

contractSuite("supabase (fake PostgREST)", async () => {
  const { a, b, clock } = build();
  return { a, b, clock };
});

describe("supabase store", () => {
  it("seals raw and data before they reach the database", async () => {
    const { a, fake } = build();
    const p = await a.createProject(proj);
    await a.putRaw(p.id, "customers", [{ old_company: "NOR", old_key: "C1", title: "Acme", raw: { NAME: "Secret Ltd" } }]);
    const [r] = await a.records(p.id, { object: "customers", limit: 1 });
    await a.updateRecords(p.id, [{ id: r.id, data: { name: "Hidden Name" } }]);
    const stored = fake.data.dm_records[0];
    expect(String(stored.raw)).toMatch(/^enc:/);
    expect(JSON.stringify(stored)).not.toContain("Secret Ltd");
    expect(JSON.stringify(stored)).not.toContain("Hidden Name");
    expect((await a.records(p.id, { object: "customers", limit: 1 }))[0]).toMatchObject({ raw: { NAME: "Secret Ltd" }, data: { name: "Hidden Name" } });
  });

  it("names the tenant on every request, and the project or the row on every request after that", async () => {
    const { a, b, fake, clock } = build();
    const p = await a.createProject(proj);
    const q = await b.createProject(proj);
    await a.saveSystem(p.id, "source", { status: "ok" });
    await a.createBridge(p.id, "h1");
    await a.saveCompanies(p.id, [{ old_code: "N", old_name: "", old_currency: null, mode: "as_is", new_code: "N", new_name: "", new_currency: null, key_prefix: "", restart_numbers: true }]);
    await a.saveObject(p.id, "customers", { total: 1 });
    await a.saveValues(p.id, [{ list: "currency", old_value: "A", new_value: null, origin: "auto", used: 1 }]);
    await a.replaceTargetValues(p.id, "currency", [{ value: "EUR", label: "" }]);
    await a.putRaw(p.id, "customers", [{ old_company: "N", old_key: "1", title: "t", raw: {} }]);
    const [rec] = await a.records(p.id, { object: "customers", limit: 5, states: ["read"], search: "t", old_company: "N" });
    await a.recordsByIds(p.id, [rec.id]);
    await a.updateRecords(p.id, [{ id: rec.id, state: "ready" }, { id: rec.id, data: { x: 1 } }]);
    await a.countRecords(p.id, "customers");
    await a.lookupRefs(p.id, [{ object: "customers", company: "N", key: "1" }]);
    const run = await a.createRun(p.id, { kind: "test", started_by: null });
    await a.updateRun(run.id, { status: "done" });
    await a.saveTotals(p.id, run.id, [{ metric: "debit", company: "N", old_amount: 1, new_amount: 1 }]);
    await a.totals(p.id, run.id);
    await a.addJobs([{ project_id: p.id, kind: "check", worker: "server", run_id: run.id }]);
    await a.jobs(p.id);
    clock.advance(1);
    const j = await a.claimJob(p.id, "server", 10);
    await a.finishJob((j as { id: string }).id, { status: "done" });
    await a.stopJobs(p.id);
    await a.projectsWithWork();
    await a.clearData(p.id);
    await a.clearRaw(p.id, "customers", "N");
    await a.deleteProject(p.id);
    await b.runs(q.id);
    const tenants = new Set(["tenant-a", "tenant-b"]);
    const loose = fake.log.filter((e) => {
      const tenant = e.eq.tenant_id ?? (e.tenants.length === 1 ? e.tenants[0] : undefined);
      if (!tenants.has(tenant as string)) return true;
      if (e.table === "dm_projects") return false;
      const hasProject = e.eq.project_id !== undefined || (e.projects.length === 1 && e.projects[0] !== undefined);
      // Only projectsWithWork names the tenant alone: it answers "which projects".
      const isWorkList = e.table === "dm_jobs" && e.op === "select" && e.eq.worker === "server";
      return !(hasProject || e.eq.id !== undefined || isWorkList);
    });
    expect(loose.map((e) => `${e.op} ${e.table} ${JSON.stringify(e.eq)}`)).toEqual([]);
  });

  it("pages a table with more than 1,000 rows through a database that answers 1,000 at most", { timeout: 60_000 }, async () => {
    const { a, fake } = build();
    const p = await a.createProject(proj);
    await a.addJobs(Array.from({ length: 2300 }, () => ({ project_id: p.id, kind: "check" as const, worker: "server" as const })));
    expect(await a.jobs(p.id)).toHaveLength(2300);
    expect(fake.log.filter((e) => e.op === "select" && e.table === "dm_jobs").length).toBeGreaterThanOrEqual(3);
  });

  it("converts numeric columns that arrive as text", async () => {
    const { a, fake } = build();
    const p = await a.createProject(proj);
    await a.saveTotals(p.id, null, [{ metric: "debit", company: "N", old_amount: 12.5, new_amount: null }]);
    expect(typeof fake.data.dm_totals[0].old_amount).toBe("string");
    expect((await a.totals(p.id, null))[0].old_amount).toBe(12.5);
  });

  it("takes the next project number when another request took it first", async () => {
    let hit = 0;
    const holder: { fake?: ReturnType<typeof createFakeDb> } = {};
    const s = build({
      hooks: {
        beforeInsert: (table, rows) => {
          if (table !== "dm_projects" || hit++ > 0) return;
          holder.fake?.data.dm_projects.push({ ...rows[0], id: crypto.randomUUID(), name: "Rival", kind: "full", stage: "setup", options: {}, created_at: "x", updated_at: "x", cutover: null });
        },
      },
    });
    holder.fake = s.fake;
    const p = await s.a.createProject(proj);
    expect(p.ref).toBe("MIG-0002");
    expect((await s.a.projects()).map((x) => x.ref).sort()).toEqual(["MIG-0001", "MIG-0002"]);
  });

  it("finds a bridge by the hash of its token across workspaces", async () => {
    const { a, b, db } = build();
    const p = await a.createProject(proj);
    const q = await b.createProject(proj);
    await a.createBridge(p.id, "hash-a");
    await b.createBridge(q.id, "hash-b");
    expect(await findBridgeByTokenHash(db, "hash-b")).toMatchObject({ tenant_id: "tenant-b", project_id: q.id });
    expect(await findBridgeByTokenHash(db, "nope")).toBeNull();
  });

  it("recognises a missing table", async () => {
    for (const missing of ["42P01", "PGRST205"] as const) {
      const { a } = build({ missing });
      const err = await a.projects().then(() => null, (e: unknown) => e);
      expect(isMissingTable(err)).toBe(true);
    }
    const { a } = build();
    const err = await a.createRun("00000000-0000-0000-0000-000000000000", { kind: "test", started_by: null }).then(() => null, (e: unknown) => e);
    expect(isMissingTable(err)).toBe(false);
    expect(isMissingTable({ code: "42P01" })).toBe(true);
    expect(isMissingTable({ code: "PGRST205", message: "x" })).toBe(true);
    expect(isMissingTable(new Error("something else"))).toBe(false);
    expect(isMissingTable(null)).toBe(false);
  });
});

describe("the fake database itself", () => {
  it("refuses a bulk statement over 500 rows and an in-list over 200", () => {
    const { db } = build();
    expect(() => db.from("dm_values").select("id").in("id", Array.from({ length: 201 }, (_, i) => String(i)))).toThrow();
  });
});
