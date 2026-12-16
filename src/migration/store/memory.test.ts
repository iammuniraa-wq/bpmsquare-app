import { describe, expect, it } from "vitest";
import { findMemoryBridge, memoryStore, newMemoryWorld } from "./memory";
import { contractSuite, makeClock } from "./test/contract";

contractSuite("memory", async () => {
  const world = newMemoryWorld();
  const clock = makeClock();
  return { a: memoryStore("tenant-a", { world, now: clock.now }), b: memoryStore("tenant-b", { world, now: clock.now }), clock };
});

describe("memory store", () => {
  it("hands out copies, so a caller cannot change what is stored", async () => {
    const s = memoryStore("t");
    const p = await s.createProject({ name: "x", kind: "full", source_type: "files", target_type: "bc", access: "files", options: {}, created_by: null, cutover: null });
    p.name = "changed";
    expect((await s.project(p.id))?.name).toBe("x");
  });
  it("finds a bridge by token hash across workspaces", async () => {
    const world = newMemoryWorld();
    const s = memoryStore("t", { world });
    const p = await s.createProject({ name: "x", kind: "full", source_type: "files", target_type: "bc", access: "files", options: {}, created_by: null, cutover: null });
    await s.createBridge(p.id, "h1");
    expect(findMemoryBridge(world, "h1")).toMatchObject({ tenant_id: "t", project_id: p.id });
    expect(findMemoryBridge(world, "nope")).toBeNull();
  });
});
