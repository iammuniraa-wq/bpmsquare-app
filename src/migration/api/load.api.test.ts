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
