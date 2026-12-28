import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadBuilding } from "../modules/buildInput";
import { memoryModuleStore } from "../modules/store";
import { buildingWorld, type BuildingWorld } from "../runner/buildingHarness";
import { tick } from "../runner/tick";
import { memoryStore } from "../store/memory";
import { ApiError, buildingApi } from "../ui/api";
import type { ApiDeps, Gate } from "./deps";
import { handle } from "./router";

let w: BuildingWorld;
let d: ApiDeps;
const id = (): string => w.project.id;

const deps = (modules = w.modules): ApiDeps => ({
  store: w.store, modules, userId: "user-1", seal: (t: string) => t, unseal: (t: string) => t, now: () => w.clock.now, audit: async () => undefined, runner: w.deps,
}) as unknown as ApiDeps;
const gate = (): Gate => ({ admin: async () => d, bridge: async () => null, cron: async () => null, forTenant: async () => d });

beforeEach(async () => {
  w = await buildingWorld();
  w.d365.sets.set("CustomerPaymentMethods", [{ Name: "CASH", dataAreaId: "SRC" }]);
  d = deps();
  // The screens' own client functions run against the real router: fetch is the router.
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(`https://app.example.com${url}`);
    const path = u.pathname.replace(/^\/api\/migration\//, "").split("/").map(decodeURIComponent);
    return handle(new Request(u, init), path, gate());
  });
});
afterEach(() => vi.unstubAllGlobals());

const worker = async (): Promise<void> => {
  await tick(w.deps, id(), 600_000);
};

describe("the building routes, called by the screens' own client functions", () => {
  it("a list that failed in an earlier reading and was read again does not keep the reading failed", async () => {
    await buildingApi.read(id());
    await worker();
    const first = (await w.store.jobs(id())).filter((j) => j.kind === "evidence")[0];
    await w.store.finishJob(first.id, { status: "failed", message: "The system did not answer within 60 seconds." });
    expect((await buildingApi.get(id())).reading.state).toBe("failed");
    await buildingApi.read(id());
    await worker();
    const v = await buildingApi.get(id());
    expect(v.reading.state).toBe("done");
  });

  it("answer every call with the shapes the screen reads", async () => {
    let v = await buildingApi.get(id());
    expect(v.floors).toHaveLength(12);
    expect(v.project).toMatchObject({ id: id(), start: "copy" });
    expect(v.card?.id).toBe("setup:build:read");
    expect(v.needs_update).toBeNull();

    v = await buildingApi.read(id());
    expect(v.reading.state).toBe("reading");
    expect(v.card).toBeNull();
    await worker();
    v = await buildingApi.get(id(), "NEW1");
    expect(v.reading.state).toBe("done");
    expect(v.company).toBe("NEW1");
    expect(v.card?.id).toBe("same:build:all");

    const asked = await buildingApi.get(id(), "NEW1", "decide:gl:history");
    expect(asked.card?.id).toBe("decide:gl:history");

    v = await buildingApi.answer(id(), { card: "same:build:all", option: "yes" });
    expect(v.undo).not.toBeNull();
    const again = await buildingApi.get(id(), "NEW1", "same:build:all");
    expect(again.card?.id).toBe("same:build:all");
    v = await buildingApi.answer(id(), { card: "same:build:all", option: "yes" });
    v = await buildingApi.undo(id());
    expect(v.card?.id).toBe("same:build:all");

    v = await buildingApi.later(id(), "decide:gl:history");
    expect(v.card?.id).not.toBe("decide:gl:history");

    expect(await buildingApi.say(id(), "show AR", null)).toMatchObject({ did: "show", floor: "ar" });
    expect((await buildingApi.say(id(), "blah blah", null)).did).toBe("none");

    const floor = await buildingApi.floor(id(), "ar", "NEW1");
    expect(floor.floor.id).toBe("ar");
    expect(floor.items.some((i) => i.id === "ar:mop")).toBe(true);
    const item = await buildingApi.item(id(), "ar", "mop", "NEW1");
    expect(item).toMatchObject({ id: "ar:mop", company: "NEW1" });
    expect(Array.isArray(item.rows)).toBe(true);

    const b = await loadBuilding({ store: w.store, modules: w.modules, now: () => w.clock.now }, w.project);
    const line = b.hand[0];
    expect(line).toBeDefined();
    const after = await buildingApi.hand(id(), { module: line.module, step: line.step, item: line.item, done: true });
    expect(after.hand.find((h) => h.item === line.item)?.done).toBe(true);

    await expect(buildingApi.load(id(), "NEW1", "test")).rejects.toMatchObject({ status: 409 });
    await expect(buildingApi.load(id(), "NEW1", "live")).rejects.toBeInstanceOf(ApiError);
  });

  it("refuse a question that has changed (409), an answer that is not one (422), and another workspace's project (404)", async () => {
    await buildingApi.read(id());
    await worker();
    await expect(buildingApi.answer(id(), { card: "same:build:nothing", option: "yes" })).rejects.toMatchObject({ status: 409, message: "This question has changed" });
    await expect(buildingApi.answer(id(), { card: "same:build:all", option: "nope" })).rejects.toMatchObject({ status: 422 });
    await expect(buildingApi.undo(id())).rejects.toMatchObject({ status: 409 });
    const other = memoryStore("tenant-b", { world: w.world, now: () => w.clock.now });
    d = { ...deps(memoryModuleStore(other)), store: other } as ApiDeps;
    await expect(buildingApi.get(id())).rejects.toMatchObject({ status: 404 });
    await expect(buildingApi.read(id())).rejects.toMatchObject({ status: 404 });
  });

  it("say needs_update and show the sql card while 0287 is pending, and stay out of the way of the old routes", async () => {
    d = deps(memoryModuleStore(w.store, () => w.clock.now, { pending: true }));
    const v = await buildingApi.get(id());
    expect(v.needs_update).toBe("0287");
    expect(v.card?.id).toBe("setup:build:sql");
    await expect(buildingApi.read(id())).rejects.toMatchObject({ status: 409 });
    expect(await d.store.project(id())).not.toBeNull();
  });
});

describe("a by-hand item whose check failed", () => {
  it("cannot be ticked, and can be accepted with a reason", async () => {
    w.d365.sets.set("NumberSequencesReferences", [{ ScopeValue: "SRC", DataTypeName: "CustAccount", NumberSequenceCode: "A" }, { ScopeValue: "NEW1", DataTypeName: "CustAccount", NumberSequenceCode: "" }]);
    await buildingApi.read(id());
    await worker();
    const line = { module: "gl" as const, step: "glhand", item: "seqcodes", done: true };
    await expect(buildingApi.hand(id(), line)).rejects.toMatchObject({ status: 422 });
    await expect(buildingApi.hand(id(), { ...line, reason: "short" })).rejects.toMatchObject({ status: 422 });
    const floor = await buildingApi.hand(id(), { ...line, reason: "These codes are given by hand after go-live" });
    expect(floor.hand.find((h) => h.item === "seqcodes")).toMatchObject({ done: true, reason: "These codes are given by hand after go-live" });
  });
});
