import { beforeEach, describe, expect, it } from "vitest";
import { buildingWorld, type BuildingWorld } from "../runner/buildingHarness";
import { planReading } from "../runner/evidence";
import { tick } from "../runner/tick";
import { answer, load, viewOf } from "./building";
import type { ApiDeps } from "./deps";

let w: BuildingWorld;
let d: ApiDeps;
const body = (b: unknown): Request => new Request("https://app.example.com/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const fresh = async () => (await w.store.project(w.project.id)) ?? w.project;
const go = (system: string) => load(d, w.project.id, body({ company: "NEW1", system }));

beforeEach(async () => {
  w = await buildingWorld();
  w.d365.sets.set("CustomerPaymentMethods", [{ Name: "CASH", dataAreaId: "SRC" }]);
  d = { store: w.store, modules: w.modules, userId: "user-1", seal: (t: string) => t, unseal: (t: string) => t, now: () => w.clock.now, audit: async () => undefined, runner: w.deps } as unknown as ApiDeps;
});

const settle = async (): Promise<void> => {
  await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
  await tick(w.deps, w.project.id, 600_000);
  for (let i = 0; i < 40; i += 1) {
    const v = await viewOf(d, await fresh());
    if (!v.card || !v.card.blocks) return;
    await answer(d, w.project.id, body({ card: v.card.id, option: v.card.options[0].id }));
  }
};

describe("building/load", () => {
  it("is refused before D365 is read, and while a question that blocks is open", async () => {
    await expect(go("test")).rejects.toMatchObject({ status: 409 });
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    await expect(go("test")).rejects.toMatchObject({ status: 409, message: "Answer the open question first" });
    expect(await w.store.runs(w.project.id)).toHaveLength(0);
  });

  it("is refused for the live system until the migration is signed off, and for a company that is not part of it", async () => {
    await settle();
    await expect(go("live")).rejects.toMatchObject({ status: 409, message: "Sign off first" });
    await expect(load(d, w.project.id, body({ company: "NOPE", system: "test" }))).rejects.toMatchObject({ status: 422 });
    await expect(load(d, w.project.id, body({ company: "NEW1", system: "x" }))).rejects.toMatchObject({ status: 422 });
    expect(await w.store.runs(w.project.id)).toHaveLength(0);
  });

  it("starts one run at a time, and the view says a load is going", async () => {
    await settle();
    const v = await go("test");
    expect(v.may_load).toBe(false);
    expect(v.run?.state).toMatch(/running|waiting/);
    await expect(go("test")).rejects.toMatchObject({ status: 409 });
    expect((await w.store.runs(w.project.id)).filter((r) => r.status === "running")).toHaveLength(1);
    await expect(answer(d, w.project.id, body({ card: "same:build:all", option: "yes" }))).rejects.toMatchObject({ status: 409 });
  });

  it("is refused for a stage that is closed", async () => {
    await settle();
    await w.store.updateProject(w.project.id, { stage: "live" });
    await expect(go("test")).rejects.toMatchObject({ status: 409 });
  });

  it("is refused while 0287 is pending", async () => {
    await settle();
    const { memoryModuleStore } = await import("../modules/store");
    d = { ...d, modules: memoryModuleStore(w.store, () => w.clock.now, { pending: true }) } as ApiDeps;
    await expect(go("test")).rejects.toMatchObject({ status: 409, message: "Run the database update first" });
  });
});

describe("building/load of chosen floors", () => {
  const notes: string[] = [];
  const read = async (): Promise<void> => {
    d = { ...d, audit: async (e: { note?: string }) => { if (e.note) notes.push(e.note); } } as unknown as ApiDeps;
    notes.length = 0;
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
  };
  const answerOnly = async (ids: string[]): Promise<void> => {
    for (const c of ids) {
      const v = await viewOf(d, await fresh(), { card: c });
      if (v.card?.id === c) await answer(d, w.project.id, body({ card: c, option: v.card.options[0].id }));
    }
  };
  const goFloors = (floors: unknown) => load(d, w.project.id, body({ company: "NEW1", system: "test", floors }));
  const runJobs = async () => {
    const run = (await w.store.runs(w.project.id)).find((r) => r.status === "running");
    return run ? w.store.jobs(w.project.id, { run_id: run.id }) : [];
  };

  it("loads one floor while another floor still has an open question, and makes jobs only for that floor", async () => {
    await read();
    await answerOnly(["same:build:all", "decide:ar:pp", "decide:ar:openonly"]);
    const before = await viewOf(d, await fresh());
    expect(before.may_load).toBe(false);
    expect(before.floors.find((f) => f.id === "ar")?.may_load).toBe(true);
    expect(before.floors.find((f) => f.id === "gl")?.may_load).toBe(false);
    await expect(go("test")).rejects.toMatchObject({ status: 409, message: "Answer the open question first" });
    const v = await goFloors(["ar"]);
    expect(v.floors.every((f) => !f.may_load)).toBe(true);
    const jobs = await runJobs();
    const items = jobs.filter((j) => j.kind === "item" || j.kind === "evidence").map((j) => (j.state as { module: string }).module);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((m) => m === "ar")).toBe(true);
    expect(jobs.filter((j) => j.kind === "load").map((j) => j.object)).toEqual(["customer_invoices"]);
    expect(notes.at(-1)).toBe("Load started: company NEW1, test system, floors Accounts receivable");
  });

  it("retries a refusal met in a one-floor load on that floor while another floor still has an open question", async () => {
    w.d365.sets.set("CustomerPaymentMethods", [{ Name: "CASH", dataAreaId: "SRC" }, { Name: "CARD", dataAreaId: "SRC" }]);
    await read();
    await answerOnly(["same:build:all", "decide:ar:pp", "decide:ar:openonly"]);
    w.d365.refuse = (method, set, b) => (method === "POST" && set === "CustomerPaymentMethods" && b.Name === "CARD" ? { status: 400, message: "The number sequence is missing" } : null);
    await goFloors(["ar"]);
    for (let i = 0; i < 80 && (await w.store.jobs(w.project.id, { status: ["queued", "leased"] })).length; i += 1) {
      await tick(w.deps, w.project.id, 600_000);
      w.clock.now = new Date(w.clock.now.getTime() + 30_000);
    }
    const asked = await viewOf(d, await fresh(), { card: "refusal:ar:mop:NEW1" });
    expect(asked.card?.id).toBe("refusal:ar:mop:NEW1");
    expect(asked.floors.find((f) => f.id === "gl")?.may_load).toBe(false);
    w.d365.refuse = null;
    await answer(d, w.project.id, body({ card: "refusal:ar:mop:NEW1", option: "retry" }));
    const items = (await runJobs()).filter((j) => j.kind === "item" || j.kind === "evidence").map((j) => (j.state as { module: string }).module);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((m) => m === "ar")).toBe(true);
  });

  it("is held by a question for the whole building only when that question settles items on the chosen floor", async () => {
    await read();
    await answerOnly(["decide:ar:pp", "decide:ar:openonly", "decide:gl:history"]);
    const v = await viewOf(d, await fresh());
    expect(v.card?.id).toBe("same:build:all");
    expect(v.card?.floor).toBeNull();
    expect(v.card?.counts).toEqual({ ar: 1 });
    expect(v.floors.find((f) => f.id === "ar")?.may_load).toBe(false);
    expect(v.floors.find((f) => f.id === "gl")?.may_load).toBe(true);
    await expect(goFloors(["ar"])).rejects.toMatchObject({ status: 409, message: "Answer the open question first" });
    expect(await w.store.runs(w.project.id)).toHaveLength(0);
    await goFloors(["gl"]);
    expect((await runJobs()).filter((j) => j.kind === "load").map((j) => j.object)).toEqual(["ledger_balances"]);
    expect(notes.at(-1)).toBe("Load started: company NEW1, test system, floors General ledger");
  });

  it("still refuses a floor that has its own open question", async () => {
    await read();
    await expect(goFloors(["ar"])).rejects.toMatchObject({ status: 409, message: "Answer the open question first" });
    await answerOnly(["same:build:all", "decide:ar:pp", "decide:ar:openonly"]);
    await expect(goFloors(["gl"])).rejects.toMatchObject({ status: 409, message: "Answer the open question first" });
    await expect(goFloors(["gl", "ar"])).rejects.toMatchObject({ status: 409, message: "Answer the open question first" });
    expect(await w.store.runs(w.project.id)).toHaveLength(0);
  });

  it("refuses a floor that is not valid", async () => {
    await settle();
    for (const bad of [["roof"], [], "ar", [1]]) await expect(goFloors(bad)).rejects.toMatchObject({ status: 422, message: "A floor is not valid" });
    expect(await w.store.runs(w.project.id)).toHaveLength(0);
  });

  it("without floors, loads every floor as before", async () => {
    await read();
    await settle();
    await go("test");
    expect((await runJobs()).filter((j) => j.kind === "load").map((j) => j.object)).toEqual(["ledger_balances", "customer_invoices"]);
    expect(notes.at(-1)).toBe("Load started: company NEW1, test system");
  });
});
