import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OnlineClient, ProjectRow, SourceCompany, Store, TargetAdapter, TargetFacts } from "../contract";
import { memoryModuleStore } from "../modules/store";
import { memoryStore, newMemoryWorld, type MemoryWorld } from "../store/memory";
import type { ApiDeps, Gate } from "./deps";

vi.mock("../runner/plan", () => ({
  unansweredBatches: vi.fn(async () => []),
  planRead: vi.fn(async () => undefined),
  planCheck: vi.fn(async () => undefined),
  planRun: vi.fn(async (s: Store, p: ProjectRow, kind: "test" | "final", userId: string | null) => s.createRun(p.id, { kind, started_by: userId })),
}));
vi.mock("../runner/tick", () => ({ tick: vi.fn(async () => ({ worked: 0 })) }));
const { handle } = await import("./router");
const { doneByModules } = await import("./build");

const COMPANIES: SourceCompany[] = [{ code: "PCBC", name: "PCBC", currency: "SAR" }];
let facts: TargetFacts | null;
let reads = 0;
const target: TargetAdapter = {
  type: "fo", batch: 100, supports: () => true, fieldName: (_o, f) => f.toUpperCase(),
  test: async () => ({ ok: true, companies: COMPANIES }), listValues: async () => [], ensureCompany: async () => ({ created: false }),
  start: async () => ({ ticket: "t" }), poll: async () => ({ status: "done", errors: [] }), totals: async () => ({}),
  facts: async () => { reads += 1; if (!facts) throw new Error("D365 said no"); return facts; },
};

let world: MemoryWorld;
const clock = new Date("2026-12-20T10:00:00Z");
const deps = (): ApiDeps => {
  const store = memoryStore("tenant-a", { world, now: () => clock });
  return {
    store, modules: memoryModuleStore(store, () => clock), userId: "user-1", seal: (t: string) => `sealed:${t}`, unseal: (t: string) => t.replace(/^sealed:/, ""), now: () => clock, audit: async () => undefined,
    runner: { store, bridgePacks: {}, targets: { fo: target, bc: target }, now: () => clock, client: async () => ({}) as OnlineClient, onlinePacks: {} },
  } as unknown as ApiDeps;
};
let d: ApiDeps;
const gate = (): Gate => ({ admin: async () => d, bridge: async () => null, cron: async () => null, forTenant: async () => d });
async function call(method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: {} };
  if (body !== undefined) { init.body = JSON.stringify(body); (init.headers as Record<string, string>)["content-type"] = "application/json"; }
  const res = await handle(new Request(`https://app.example.com/api/migration/${path}`, init), path.split("/"), gate());
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
const good = (): TargetFacts => ({
  companies: { PCBC: { exists: true, currency: "SAR", country: "SAU", chart: "PCBS", calendar: true, sequences: ["Customer account", "Customer invoice", "Customer payment voucher", "Vendor account"], probes: { coa: 1, dim: 1, jrn: 1, taxc: 1, taxg: 1, itg: 1 } } },
  dimensions: { ledger: ["MainAccount", "Department"], fallback: ["Department"] },
});

let id: string;
beforeEach(async () => {
  world = newMemoryWorld();
  d = deps();
  facts = good();
  reads = 0;
  id = (await call("POST", "projects", { name: "PCBS", kind: "full", source_type: "fo", target_type: "fo", access: "files" })).body.id;
  await d.store.saveCompanies(id, [{ old_code: "MAIN", old_name: "Main", old_currency: "SAR", mode: "as_is", new_code: "PCBC", new_name: "PCBC", new_currency: "SAR", key_prefix: "", restart_numbers: false }]);
});
const connect = () => d.store.saveSystem(id, "target_test", { product: "fo", config: { url: "https://x.operations.dynamics.com", directory_id: "d", client_id: "c" }, secrets: "sealed:{}", status: "ok" });

describe("the build order of a project", () => {
  it("shows five levels bottom up, locked until the one below is done, and does not read D365 by itself", async () => {
    await connect();
    const v = (await call("GET", `projects/${id}/build`)).body;
    expect(reads).toBe(0);
    expect(v.levels.map((l: any) => l.id)).toEqual(["L1", "L2", "L3", "L4", "L5"]);
    expect(v.levels[0].lock).toBeNull();
    expect(v.levels[3].lock).toBe("Finish Foundation first");
    expect(v.levels[3].modules.find((m: any) => m.id === "ar")).toMatchObject({ available: true });
    expect(v.levels[4].modules[0]).toMatchObject({ id: "pma", available: true });
    expect(v.levels[4].modules[1]).toMatchObject({ id: "budget", available: false, state: "planned" });
  });

  it("without a connection the one prerequisite is the connection, and it blocks", async () => {
    const v = (await call("GET", `projects/${id}/build`)).body;
    expect(v.connected).toBe(false);
    expect(v.prereqs).toEqual([expect.objectContaining({ id: "connection", state: "missing" })]);
    expect(v.block).toContain("connection");
    const c = (await call("POST", `projects/${id}/build/check`)).body;
    expect(c.block).toContain("connection");
    expect(reads).toBe(0);
  });

  it("a check reads D365 once, keeps the answer, and a ready target opens the foundation and unlocks the rest as each level is read", async () => {
    await connect();
    const v = (await call("POST", `projects/${id}/build/check`)).body;
    expect(reads).toBe(1);
    expect(v.block).toBeNull();
    expect(v.prereqs.map((r: any) => r.state)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
    expect(v.levels.map((l: any) => l.status)).toEqual(["done", "done", "done", "open", "open"]);
    expect(v.levels[3].lock).toBeNull();
    expect(v.levels[4].lock).toBe("Finish Sub-ledgers first");
    const again = (await call("GET", `projects/${id}/build`)).body;
    expect(reads).toBe(1);
    expect(again.read_at).toBe(clock.toISOString());
  });

  it("a missing company blocks everything, a missing level keeps the levels above it locked, and marking it done opens them", async () => {
    await connect();
    facts = good();
    facts.companies.PCBC.probes.coa = 0;
    const v = (await call("POST", `projects/${id}/build/check`)).body;
    expect(v.levels[1]).toMatchObject({ status: "open" });
    expect(v.levels[3].lock).toBe("Finish General ledger first");
    const marked = (await call("PUT", `projects/${id}/build/levels/L2`, { done: true })).body;
    expect(marked.levels[1]).toMatchObject({ status: "done", marked: true });
    expect(marked.levels[3].lock).toBeNull();
    facts = { companies: { PCBC: { ...good().companies.PCBC, exists: false } }, dimensions: good().dimensions };
    const none = (await call("POST", `projects/${id}/build/check`)).body;
    expect(none.block).toContain("company");
    expect(none.levels[0].status).toBe("open");
  });

  it("a D365 that cannot be read says so and blocks nothing it did not see", async () => {
    await connect();
    facts = null;
    const v = (await call("POST", `projects/${id}/build/check`)).body;
    expect(v.prereqs[1]).toMatchObject({ id: "read", state: "unread", detail: "D365 said no" });
    expect(v.block).toBeNull();
  });

  it("does not know a level that is not one, nor a project of another workspace", async () => {
    expect((await call("PUT", `projects/${id}/build/levels/L9`, { done: true })).status).toBe(404);
    d = { ...deps(), store: memoryStore("tenant-b", { world, now: () => clock }) } as ApiDeps;
    d.modules = memoryModuleStore(d.store);
    expect((await call("GET", `projects/${id}/build`)).status).toBe(404);
  });
});

describe("a level done by its modules", () => {
  const mods = [{ id: "ar", available: true }, { id: "ap", available: false }, { id: "fa", available: true }] as const;
  it("is done when receivables are done and fixed assets were never started", () => {
    expect(doneByModules(mods, new Map([["ar", "done"], ["ap", "planned"], ["fa", "not_started"]]))).toBe(true);
  });
  it("is not done while fixed assets are in progress, nor when nothing was started", () => {
    expect(doneByModules(mods, new Map([["ar", "done"], ["fa", "in_progress"]]))).toBe(false);
    expect(doneByModules(mods, new Map([["ar", "not_started"], ["fa", "not_started"]]))).toBe(false);
  });
});
