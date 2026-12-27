import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiDeps, Gate } from "../api/deps";
import { handle } from "../api/router";
import { buildingApi } from "../ui/api";
import { buildingWorld, type BuildingWorld } from "./buildingHarness";
import { tick } from "./tick";
import { CUT_LINE, LEASE_S } from "./util";

// A step whose call is ended by the server's time limit never saves, so its lease runs out and the next call starts it again. Without a count that loops forever.

let w: BuildingWorld;
const id = (): string => w.project.id;

beforeEach(async () => {
  w = await buildingWorld();
  const d = { store: w.store, modules: w.modules, userId: "user-1", seal: (t: string) => t, unseal: (t: string) => t, now: () => w.clock.now, audit: async () => undefined, runner: w.deps } as unknown as ApiDeps;
  const gate: Gate = { admin: async () => d, bridge: async () => null, cron: async () => null, forTenant: async () => d };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(`https://app.example.com${url}`);
    return handle(new Request(u, init), u.pathname.replace(/^\/api\/migration\//, "").split("/").map(decodeURIComponent), gate);
  });
});
afterEach(() => vi.unstubAllGlobals());

/** Claims the first due job and lets its lease run out, as a call cut off mid-step does. */
const cutOff = async (): Promise<void> => {
  expect(await w.store.claimJob(id(), "server", LEASE_S)).not.toBeNull();
  w.clock.now = new Date(w.clock.now.getTime() + (LEASE_S + 1) * 1000);
};

describe("a step cut off by the server's time limit", () => {
  it("a reading list cut off three times in a row is kept as not read and the reading finishes", async () => {
    await buildingApi.read(id());
    const first = (await w.store.jobs(id())).find((j) => j.kind === "evidence")!;
    for (let i = 0; i < 3; i += 1) await cutOff();
    expect((await w.store.jobs(id())).find((j) => j.id === first.id)?.state.cut).toBe(2);
    await tick(w.deps, id(), 600_000);
    const jobs = await w.store.jobs(id());
    expect(jobs.filter((j) => j.status === "queued" || j.status === "leased")).toEqual([]);
    expect(jobs.find((j) => j.id === first.id)?.status).toBe("done");
    expect(jobs.every((j) => j.state.cut === undefined)).toBe(true);
    const reading = (await buildingApi.get(id())).reading;
    expect(reading.state).toBe("done");
    expect(reading.done).toBe(reading.lists);
  });

  it("any other job cut off three times in a row fails with the reason instead of running forever", async () => {
    await w.store.addJobs([{ project_id: id(), kind: "control", worker: "server" }]);
    for (let i = 0; i < 3; i += 1) await cutOff();
    await tick(w.deps, id(), 600_000);
    const job = (await w.store.jobs(id())).find((j) => j.kind === "control")!;
    expect(job).toMatchObject({ status: "failed", message: CUT_LINE });
  });

  it("a step cut off once and then finished carries no count into its next step", async () => {
    await buildingApi.read(id());
    await cutOff();
    await tick(w.deps, id(), 600_000);
    expect((await w.store.jobs(id())).every((j) => j.status === "done" && j.state.cut === undefined)).toBe(true);
    expect((await buildingApi.get(id())).reading.state).toBe("done");
  });
});
