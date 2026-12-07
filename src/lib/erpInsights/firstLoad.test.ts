import { describe, expect, it, vi } from "vitest";
import { T1, fakeAdmin } from "@/lib/middleware/testHarness";
import { entityConfig } from "@/lib/connectors/d365/catalog";

vi.mock("server-only", () => ({}));

import { firstLoadPercent } from "./firstLoad";
import { formatDone, formatProgress } from "./pure";
import { lastRunLine } from "@/app/(app)/settings/middleware/resyncLogic";

const ec = entityConfig({ product: "fo", entities: {} }, "production_orders")!;
const projects = Array.from({ length: 40 }, (_, i) => ({ tenant_id: T1, erp_id: `P${i}`, status: "active" }));
const progress = (req: number) => formatProgress({ since: null, passStart: "2026-12-07T00:00:00.000Z", req, last: null });

describe("first load progress", () => {
  it("is the share of requests already read", async () => {
    const { client } = fakeAdmin({ contract_projects: projects });
    // 40 projects in groups of 20 = 2 requests; one done = 50 %
    expect(await firstLoadPercent(client, T1, "production_orders", { ...ec, enabled: true }, {}, progress(1))).toBe(50);
  });
  it("moves while one request is read over several runs", async () => {
    const { client } = fakeAdmin({ contract_projects: projects });
    const at = (skip: number) => formatProgress({ since: null, passStart: "2026-12-07T00:00:00.000Z", req: 0, last: String(skip), scope: undefined });
    const a = await firstLoadPercent(client, T1, "production_orders", { ...ec, enabled: true }, {}, at(20000));
    const b = await firstLoadPercent(client, T1, "production_orders", { ...ec, enabled: true }, {}, at(60000));
    expect(b!).toBeGreaterThan(a!);
  });
  it("is null when nothing is in progress", async () => {
    const { client } = fakeAdmin({ contract_projects: projects });
    expect(await firstLoadPercent(client, T1, "production_orders", { ...ec, enabled: true }, {}, null)).toBeNull();
    expect(await firstLoadPercent(client, T1, "production_orders", { ...ec, enabled: true }, {}, formatDone("2026-12-07T00:00:00.000Z"))).toBeNull();
  });
  it("shows in the entity's last-run line", () => {
    expect(lastRunLine({ running: false, last_run: null, first_load: 40 })).toBe("First load 40 %");
  });
});
