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

const COMPANIES: SourceCompany[] = [{ code: "PCBC", name: "PCBC", currency: "SAR" }];
let facts: TargetFacts;
let there: Record<string, string>[] | null;
const gets: string[] = [];
const target: TargetAdapter = {
  type: "fo", batch: 100, supports: () => true, fieldName: (_o, f) => f.toUpperCase(),
  test: async () => ({ ok: true, companies: COMPANIES }), listValues: async () => [], ensureCompany: async () => ({ created: false }),
  start: async () => ({ ticket: "t" }), poll: async () => ({ status: "done", errors: [] }), totals: async () => ({}),
  facts: async () => facts,
  records: async (_c, q) => { gets.push(`${q.set}|${q.company}|${q.select.join(",")}`); return there; },
  entityFieldsByName: async (_c, entity) => ({
    entity, set: "CustomerMethodOfPayments", company: true,
    fields: [{ name: "MethodOfPayment", label: "Method of payment", type: "String", required: true, key: true }, { name: "Description", label: "Description", type: "String", required: false, key: false }],
  }),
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
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); (init.headers as Record<string, string>)["content-type"] = "application/json"; }
  const res = await handle(new Request(`https://app.example.com/api/migration/${path}`, init), path.split("/"), gate());
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
const csvFile = (name: string, rows: string[][]): FormData => {
  const f = new FormData();
  f.set("file", new File([rows.map((r) => r.join(",")).join("\n")], name));
  return f;
};

let id: string;
const connect = () => d.store.saveSystem(id, "target_test", { product: "fo", config: { url: "https://x.operations.dynamics.com", directory_id: "d", client_id: "c" }, secrets: "sealed:{}", status: "ok" });
beforeEach(async () => {
  world = newMemoryWorld();
  d = deps();
  gets.length = 0;
  there = [];
  facts = { companies: { PCBC: { exists: true, currency: "SAR", country: "SAU", chart: "PCBS", calendar: true, sequences: ["Customer account", "Free text invoice", "Customer payment journal"], probes: { coa: 1, dim: 1, jrn: 1, taxc: 1, taxg: 1, itg: 1 } } }, dimensions: { ledger: ["MainAccount"], fallback: ["Department"] } };
  id = (await call("POST", "projects", { name: "PCBS", kind: "full", source_type: "fo", target_type: "fo", access: "files" })).body.id;
  await d.store.saveCompanies(id, [{ old_code: "MAIN", old_name: "Main", old_currency: "SAR", mode: "as_is", new_code: "PCBC", new_name: "PCBC", new_currency: "SAR", key_prefix: "", restart_numbers: false }]);
});

describe("corrections", () => {
  const upload = () => call("POST", `projects/${id}/modules/ar/steps/mop/file`, csvFile("mop.csv", [["MethodOfPayment", "Description"], ["CASH", "Cash"], ["WAYTOOLONGCODE", "Long"], ["", "Empty"], ["BANK", "Bank"], ["CASH", "Again"]]));

  it("lists only what D365 would refuse, with the line and the value", async () => {
    await upload();
    const v = (await call("GET", `projects/${id}/modules/ar/corrections`)).body;
    expect(v.steps).toHaveLength(1);
    const s = v.steps[0];
    expect(s).toMatchObject({ id: "mop", kind: "entity", rows: 5, problems: 3 });
    expect(s.issues.map((i: any) => [i.line, i.kind, i.fixable])).toEqual([[3, "long", true], [4, "empty", true], [6, "duplicate", true]]);
    expect(s.kinds.map((k: any) => k.kind)).toEqual(["long", "empty", "duplicate"]);
  });

  it("fixes one row in the file, the step is checked again and the others stay", async () => {
    await upload();
    const r = await call("POST", `projects/${id}/modules/ar/steps/mop/fix`, { field: "MethodOfPayment", to: "LONG", row: 1 });
    expect(r.status).toBe(200);
    expect(r.body.steps[0].problems).toBe(2);
    const detail = (await call("GET", `projects/${id}/modules/ar/steps/mop`)).body;
    expect(detail.checked).toMatchObject({ problems: 2, ready: 3 });
  });

  it("fixes every row with the same wrong value at once", async () => {
    await call("POST", `projects/${id}/modules/ar/steps/mop/file`, csvFile("mop.csv", [["MethodOfPayment", "Description"], ["A", "x"], ["B", "y"], ["TOOLONGCODEHERE", "p"], ["TOOLONGCODEHERE", "q"]]));
    const r = await call("POST", `projects/${id}/modules/ar/steps/mop/fix`, { field: "MethodOfPayment", to: "SHORT", from: "TOOLONGCODEHERE" });
    expect(r.status).toBe(200);
    expect(r.body.steps).toHaveLength(1);
    expect(r.body.steps[0].issues.map((i: any) => i.kind)).toEqual(["duplicate"]);
  });

  it("refuses a fix for a row without a problem, and one for a step that is not a file", async () => {
    await upload();
    expect((await call("POST", `projects/${id}/modules/ar/steps/mop/fix`, { field: "MethodOfPayment", to: "X", row: 0 })).status).toBe(422);
    expect((await call("POST", `projects/${id}/modules/ar/steps/cust/fix`, { field: "x", to: "X", row: 0 })).status).toBe(422);
  });
});

describe("what D365 already has", () => {
  it("says a step cannot be compared before its fields were read, and never calls D365 for it", async () => {
    await connect();
    await call("POST", `projects/${id}/modules/ar/steps/mop/file`, csvFile("mop.csv", [["MethodOfPayment", "Description"], ["CASH", "Cash"]]));
    const v = (await call("POST", `projects/${id}/modules/ar/exists`, {})).body;
    const mop = v.steps.find((s: any) => s.id === "mop");
    expect(mop).toMatchObject({ state: "unreadable" });
    expect(mop.note).toContain("Read every field");
    expect(gets).toEqual([]);
  });

  it("compares rows with the records of D365: already there, differs, new", async () => {
    await connect();
    await call("POST", `projects/${id}/modules/ar/steps/mop/file`, csvFile("mop.csv", [["MethodOfPayment", "Description"], ["CASH", "Cash"], ["BANK", "Bank transfer"], ["CARD", "Card"]]));
    await call("POST", `projects/${id}/modules/ar/steps/mop/fields`, { entity: "CustomerMethodOfPayment" });
    there = [{ MethodOfPayment: "cash", Description: "Cash" }, { MethodOfPayment: "BANK", Description: "Bank" }];
    const v = (await call("POST", `projects/${id}/modules/ar/exists`, {})).body;
    const mop = v.steps.find((s: any) => s.id === "mop");
    expect(mop.state).toBe("read");
    expect(mop.summary).toEqual({ in_file: 3, already: 1, new: 1, differs: 1 });
    expect(mop.rows.map((r: any) => [r.key, r.state, r.differs])).toEqual([["CASH", "already", []], ["BANK", "differs", ["Description"]]]);
    expect(gets).toEqual(["CustomerMethodOfPayments|PCBC|MethodOfPayment,Description"]);
    expect(v.company).toBe("PCBC");
  });

  it("an object step is compared by its key, and an item that is not known yet says so", async () => {
    await connect();
    const v = (await call("POST", `projects/${id}/modules/ar/exists`, {})).body;
    expect(v.steps.find((s: any) => s.id === "cust")).toMatchObject({ kind: "object", state: "nofile" });
  });

  it("D365 that cannot answer is not a mistake of the file", async () => {
    await connect();
    await call("POST", `projects/${id}/modules/ar/steps/mop/file`, csvFile("mop.csv", [["MethodOfPayment", "Description"], ["CASH", "Cash"]]));
    await call("POST", `projects/${id}/modules/ar/steps/mop/fields`, { entity: "CustomerMethodOfPayment" });
    there = null;
    const mop = (await call("POST", `projects/${id}/modules/ar/exists`, {})).body.steps.find((s: any) => s.id === "mop");
    expect(mop).toMatchObject({ state: "unreadable", note: "D365 could not be read for this" });
  });
});

describe("push", () => {
  it("is locked for one reason at a time, in the order a person would fix them", async () => {
    let v = (await call("GET", `projects/${id}/modules/ar/push`)).body;
    expect(v.lock).toBe("Connect the new system first");
    await connect();
    v = (await call("GET", `projects/${id}/modules/ar/push`)).body;
    expect(v.lock).toBe("17 questions to answer first");
    const ar = (await call("GET", `projects/${id}/modules/ar`)).body;
    for (const q of ar.questions) await call("PUT", `projects/${id}/modules/ar/answers`, { key: q.key, value: q.options[q.options.length - 1] === "No" ? "No" : q.options[0] });
    v = (await call("GET", `projects/${id}/modules/ar/push`)).body;
    expect(v.lock).toBe("Check the prerequisites first");
    facts.companies.PCBC.probes.coa = 0;
    await call("POST", `projects/${id}/build/check`);
    v = (await call("GET", `projects/${id}/modules/ar/push`)).body;
    expect(v.lock).toBe("Finish General ledger first");
    await call("PUT", `projects/${id}/build/levels/L2`, { done: true });
    v = (await call("GET", `projects/${id}/modules/ar/push`)).body;
    expect(v.lock).toBeNull();
  });

  it("refuses to push while locked, and when the next item is not ready says why", async () => {
    const locked = await call("POST", `projects/${id}/modules/ar/push`, {});
    expect(locked).toMatchObject({ status: 422 });
    await connect();
    const ar = (await call("GET", `projects/${id}/modules/ar`)).body;
    for (const q of ar.questions) await call("PUT", `projects/${id}/modules/ar/answers`, { key: q.key, value: q.options[q.options.length - 1] === "No" ? "No" : q.options[0] });
    await call("POST", `projects/${id}/build/check`);
    const waits = await call("POST", `projects/${id}/modules/ar/push`, {});
    expect(waits.status).toBe(422);
    expect(waits.body.error.length).toBeGreaterThan(0);
  });

  it("an item imported by hand is done, and unmarking brings it back", async () => {
    await connect();
    const first = (await call("GET", `projects/${id}/modules/ar/push`)).body;
    expect(first.items.find((i: any) => i.step === "mop")).toMatchObject({ how: "download", state: "waits" });
    const done = await call("POST", `projects/${id}/modules/ar/push/mark`, { step: "mop", done: true });
    expect(done.body.items.find((i: any) => i.step === "mop").state).toBe("done");
    const back = await call("POST", `projects/${id}/modules/ar/push/mark`, { step: "mop", done: false });
    expect(back.body.items.find((i: any) => i.step === "mop").state).not.toBe("done");
    expect((await call("POST", `projects/${id}/modules/ar/push/mark`, { step: "cust", done: true })).status).toBe(422);
  });

  it("does not know a module that is not built or a project of another workspace", async () => {
    expect((await call("GET", `projects/${id}/modules/gl/push`)).status).toBe(404);
    d = { ...deps(), store: memoryStore("tenant-b", { world, now: () => clock }) } as ApiDeps;
    d.modules = memoryModuleStore(d.store);
    expect((await call("GET", `projects/${id}/modules/ar/corrections`)).status).toBe(404);
  });
});

describe("a company copy", () => {
  const split = async () => {
    const r = await call("POST", "projects", { name: "Split", kind: "copy", source_type: "fo", target_type: "fo", access: "online", copy: { old_code: "PCBS", new_code: "x", new_name: "x", currency: "SAR", objects: ["setup"], restart_numbers: true, targets: [{ code: "PCBC", name: "PCBS Contracting", currency: "SAR" }, { code: "PCBT", name: "PCBS Trading", currency: "SAR" }] } });
    return r.body.id as string;
  };
  it("sorts what moves: addresses are shared, the rest is copied as it is until a person says otherwise", async () => {
    const cid = await split();
    const v = (await call("GET", `projects/${cid}/modules/ar`)).body;
    expect(v.copy.map((t: any) => t.code)).toEqual(["PCBC", "PCBT"]);
    const rows = v.what.groups.flatMap((g: any) => g.rows);
    expect(rows.find((r: any) => r.id === "addr")?.move ?? "shared").toBe("shared");
    expect(rows.find((r: any) => r.id === "mop").move).toBe("as_is");
    expect((await call("PUT", `projects/${cid}/modules/ar/steps/mop/move`, { move: "skip" })).body).toEqual({ move: "skip" });
    expect((await call("GET", `projects/${cid}/modules/ar`)).body.what.groups.flatMap((g: any) => g.rows).find((r: any) => r.id === "mop").move).toBe("skip");
    const push = (await call("GET", `projects/${cid}/modules/ar/push`)).body;
    expect(push.companies).toEqual(["PCBC", "PCBT"]);
    expect(push.items.find((i: any) => i.step === "mop")).toBeUndefined();
  });
  it("a shared item has no choice, and a project that is not a copy has no sorting", async () => {
    const cid = await split();
    expect((await call("PUT", `projects/${cid}/modules/ar/steps/addr/move`, { move: "skip" })).status).toBe(422);
    expect((await call("PUT", `projects/${id}/modules/ar/steps/mop/move`, { move: "skip" })).status).toBe(422);
    expect((await call("GET", `projects/${id}/modules/ar`)).body.copy).toBeNull();
  });
});
