import { beforeEach, describe, expect, it } from "vitest";
import type { LoadPoll, ObjectId } from "../contract";
import { answer, load, viewOf } from "../api/building";
import type { ApiDeps } from "../api/deps";
import { buildingWorld, type BuildingWorld } from "./buildingHarness";
import { planReading } from "./evidence";
import { waitingRecords } from "./plan";
import { tick } from "./tick";

let w: BuildingWorld;
let d: ApiDeps;
const sent: { object: ObjectId; company: string; keys: string[] }[] = [];
const body = (b: unknown): Request => new Request("https://app.example.com/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const fresh = async () => (await w.store.project(w.project.id)) ?? w.project;
const jobs = async () => (await w.store.jobs(w.project.id)).filter((j) => j.run_id !== null);

async function runAll(): Promise<void> {
  for (let i = 0; i < 60; i += 1) {
    await tick(w.deps, w.project.id, 600_000);
    if (!(await w.store.jobs(w.project.id, { status: ["queued", "leased"] })).length) return;
    w.clock.now = new Date(w.clock.now.getTime() + 30_000);
  }
}

async function settle(choose: (rule: string, first: string) => string = (_r, f) => f): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    const v = await viewOf(d, await fresh());
    if (!v.card || !v.card.blocks) return;
    await answer(d, w.project.id, body({ card: v.card.id, option: v.card.options.find((o) => o.id === "hand")?.id ?? choose(v.card.rule, v.card.options[0].id) }));
  }
}

/** Two payment terms read from the old company, checked, and waiting to be loaded into NEW1. The new system is a fake that takes every object. */
async function termsReady(): Promise<void> {
  await w.store.saveCompanies(w.project.id, [{ old_code: "SRC", old_name: "SRC", old_currency: null, mode: "change", new_code: "NEW1", new_name: "Company NEW1", new_currency: "AED", key_prefix: "", restart_numbers: false }]);
  await w.store.saveObject(w.project.id, "payment_terms", { included: true, total: 2, ready: 2, read_at: w.clock.now.toISOString(), columns: ["code"], fields: [{ field: "code", source: "code", rule: "as_is" }, { field: "name", source: "code", rule: "as_is" }] });
  await w.store.putRaw(w.project.id, "payment_terms", [{ old_company: "SRC", old_key: "N30", title: "N30", raw: { code: "N30" } }, { old_company: "SRC", old_key: "N60", title: "N60", raw: { code: "N60" } }]);
  const rows = await w.store.records(w.project.id, { object: "payment_terms", limit: 10 });
  await w.store.updateRecords(w.project.id, rows.map((r) => ({ id: r.id, state: "ready" as const, new_company: "NEW1", new_key: r.old_key, data: { code: r.old_key } })));
}

beforeEach(async () => {
  sent.length = 0;
  w = await buildingWorld({ start: "move" });
  w.d365.sets.set("CustomerPaymentMethods", [{ Name: "CASH", dataAreaId: "SRC" }]);
  const real = w.deps.targets.fo;
  let n = 0;
  (w.deps.targets as { fo: unknown }).fo = {
    ...real, supports: () => true, batch: 10,
    start: async (_c: unknown, p: { object: ObjectId; company: string; records: { key: string }[] }) => {
      sent.push({ object: p.object, company: p.company, keys: p.records.map((r) => r.key) });
      n += 1;
      return { ticket: `t${n}` };
    },
    poll: async (): Promise<LoadPoll> => ({ status: "done", errors: [] }),
    totals: async () => ({}),
  };
  d = { store: w.store, modules: w.modules, userId: "user-1", seal: (t: string) => t, unseal: (t: string) => t, now: () => w.clock.now, audit: async () => undefined, runner: w.deps } as unknown as ApiDeps;
  await termsReady();
  await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
  await tick(w.deps, w.project.id, 600_000);
  await settle();
});

describe("objects inside the building load", () => {
  it("are loaded in their place in the order: after the lists before them, before the lists after them, by the one runner", async () => {
    w.d365.sets.set("CustomerPaymentMethods", [{ Name: "CASH", dataAreaId: "SRC" }]);
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    const list = await jobs();
    const at = (pred: (j: (typeof list)[number]) => boolean): number => list.findIndex(pred);
    const termsLoad = at((j) => j.kind === "load" && j.object === "payment_terms");
    const termsCheck = at((j) => j.kind === "check" && j.object === "payment_terms");
    const mop = at((j) => j.kind === "item" && (j.state as { step?: string }).step === "mop");
    expect(termsLoad).toBeGreaterThan(-1);
    expect(termsCheck).toBeGreaterThan(-1);
    expect(termsCheck).toBeLessThan(termsLoad);
    // The run reads the new system's codes once, before the first object's check, and checks each object right before it loads.
    expect(list.filter((j) => j.kind === "target_values")).toHaveLength(1);
    expect(list[at((j) => j.kind === "target_values") + 1].kind).toBe("check");
    expect(list[termsLoad - 1]).toMatchObject({ kind: "check", object: "payment_terms" });
    // Terms come before methods of payment in the definition, so they are in front of them in the load.
    expect(termsLoad).toBeLessThan(mop);
    expect(list.map((j) => j.kind).slice(-2)).toEqual(["totals", "finish"]);
    await runAll();
    const terms = sent.filter((x) => x.object === "payment_terms");
    expect(terms).toHaveLength(1);
    expect(terms[0].company).toBe("NEW1");
    expect([...terms[0].keys].sort()).toEqual(["N30", "N60"]);
    const st = (await w.modules.step(w.project.id, "ar", "terms"))?.extra.pushes?.NEW1;
    expect(st).toMatchObject({ state: "done", system: "test" });
    expect(st?.read_back_at).toBeTruthy();
    expect((await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1?.state).toBe("done");
  });

  it("are not sent again by a second load once they are in", async () => {
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await runAll();
    sent.length = 0;
    await w.store.updateRun((await w.store.runs(w.project.id))[0].id, { status: "done" });
    await load(d, w.project.id, body({ company: "NEW1", system: "test" })).catch(() => undefined);
    const second = (await jobs()).filter((j) => j.kind === "load" && j.object === "payment_terms");
    // The first run's job is the only one: the second run found terms loaded and made no job for them.
    expect(second).toHaveLength(1);
  });

  it("make a final load wait while a record waits for a decision (no run is made)", async () => {
    await w.store.updateRecords(w.project.id, (await w.store.records(w.project.id, { object: "payment_terms", limit: 1 })).map((r) => ({ id: r.id, state: "waiting" as const })));
    expect(await waitingRecords(w.store, w.project.id, ["payment_terms"])).toBe(1);
    await w.store.updateProject(w.project.id, { stage: "signed_off" });
    await planReading(w.store, w.modules, await fresh(), { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    await settle();
    await expect(load(d, w.project.id, body({ company: "NEW1", system: "live" }))).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/wait for a decision|waits for a decision/) });
    expect(await w.store.runs(w.project.id)).toHaveLength(0);
  });
});
