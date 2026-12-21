import { afterEach, describe, expect, it, vi } from "vitest";
import { boardWeeks } from "@/lib/productionPlan/planners";
import { entry, item, mould } from "@/lib/productionPlan/testkit";
import type { PlanBoard } from "@/lib/productionPlan/types";
import { createCore } from "./planActions";
import type { Host } from "./planHost";

const settings = { workingDays: [6, 0, 1, 2, 3, 4], closedDays: [], hollowCoreTypes: [] };
const board = (stamp: string, day: string): PlanBoard => ({
  pending: false, moulds: [mould()], entries: [entry({ plan_date: day })], items: [item()], projects: [], needs: [], settings, today: "2026-12-21", weekStart: "2026-12-19",
  weeks: boardWeeks("2026-12-19", settings), canEdit: true, isAdmin: true, ordersWired: false, aiReady: false, stamp,
});

/** The screen as React gives it: what live() shows is still the old board right after setData. */
const setup = (server: PlanBoard) => {
  const old = board("1", "2026-12-22"), setData = vi.fn(), fail = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (u: string) => new Response(JSON.stringify(String(u).includes("/stamp") ? { stamp: server.stamp } : server), { status: 200 })));
  const host = { live: () => ({ data: old, ui: { pick: null, week: 0 }, projectProp: null }), setData, fail, busy: () => {}, say: () => {} } as unknown as Host;
  return { core: createCore(host), setData, fail };
};

describe("what another planner changed", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("is loaded and told, although the screen has not drawn it yet", async () => {
    const { core, setData } = setup(board("2", "2026-12-23"));
    expect(await core.sync()).toBe(true);
    expect(setData).toHaveBeenCalledTimes(1);
  });
  it("nothing is loaded when the stamp is the same", async () => {
    const { core, setData } = setup(board("1", "2026-12-23"));
    expect(await core.sync()).toBe(false);
    expect(setData).not.toHaveBeenCalled();
  });
  it("a change that moves no piece is loaded quietly", async () => {
    const { core, setData } = setup(board("2", "2026-12-22"));
    expect(await core.sync()).toBe(false);
    expect(setData).toHaveBeenCalledTimes(1);
  });
});
