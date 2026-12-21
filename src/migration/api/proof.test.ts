import { beforeEach, describe, expect, it } from "vitest";
import type { OnlineClient } from "../contract";
import { memoryModuleStore } from "../modules/store";
import { memoryStore, newMemoryWorld, type MemoryWorld } from "../store/memory";
import type { ApiDeps, Gate } from "./deps";
import { handle } from "./router";

type Call = { method: string; path: string; body?: Record<string, unknown> };
let calls: Call[];
let world: MemoryWorld;
let d: ApiDeps;
let id: string;
const clock = new Date("2026-12-21T10:00:00Z");

const fakeClient = (): OnlineClient => {
  const go = async (method: string, path: string, body?: Record<string, unknown>) => {
    calls.push({ method, path, body });
    if (method === "GET" && path.startsWith("/data/CustomerParameters")) return { value: [{ dataAreaId: "NEW1", CustomerAccountNumberSequence: "Seq1" }] };
    if (method === "GET") {
      const set = /\/data\/([A-Za-z]+)/.exec(path)?.[1];
      return { value: set === "PaymentTerms" ? [{ Name: "ZZ-T1", dataAreaId: "NEW1" }] : [{ PostingProfile: "ZZ-P1", dataAreaId: "NEW1" }] };
    }
    return {};
  };
  return { product: "fo", base: "https://x", get: (p: string) => go("GET", p), post: (p: string, b: Record<string, unknown>) => go("POST", p, b), patch: (p: string, b: Record<string, unknown>) => go("PATCH", p, b), putBytes: async () => undefined, getBytes: async () => new Uint8Array() } as unknown as OnlineClient;
};

const makeDeps = (): ApiDeps => {
  const store = memoryStore("tenant-a", { world, now: () => clock });
  return {
    store, modules: memoryModuleStore(store, () => clock), userId: "user-1", seal: (t: string) => `sealed:${t}`, unseal: (t: string) => t, now: () => clock, audit: async () => undefined,
    runner: { store, bridgePacks: {}, targets: {}, now: () => clock, client: async () => fakeClient(), onlinePacks: {} },
  } as unknown as ApiDeps;
};
const gate = (): Gate => ({ admin: async () => d, bridge: async () => null, cron: async () => null, forTenant: async () => d });
const post = async (body: unknown) => {
  const res = await handle(new Request(`https://app.example.com/api/migration/projects/${id}/building/proof`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), ["projects", id, "building", "proof"], gate());
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};
const connect = (status = "ok") => d.store.saveSystem(id, "target_test", { product: "fo", config: { url: "https://x.operations.dynamics.com", directory_id: "d", client_id: "c" }, secrets: "sealed:{}", status: status as "ok", info: { companies: [{ code: "NEW1", name: "New", currency: "AED" }] } });

beforeEach(async () => {
  world = newMemoryWorld();
  calls = [];
  d = makeDeps();
  const p = await d.store.createProject({ name: "Proof", kind: "full", source_type: "fo", target_type: "fo", access: "files" } as never);
  id = p.id;
});

describe("building/proof", () => {
  it("is off without confirm: write, without a connected test system, for a signed-off project and for a company that is not there", async () => {
    expect((await post({ company: "NEW1" })).status).toBe(422);
    expect((await post({ confirm: "write", company: "NEW1" })).status).toBe(409);
    await connect("failed");
    expect((await post({ confirm: "write", company: "NEW1" })).status).toBe(409);
    await connect();
    expect((await post({ confirm: "write", company: "OTHER" })).status).toBe(422);
    await d.store.updateProject(id, { stage: "signed_off" });
    expect((await post({ confirm: "write", company: "NEW1" })).status).toBe(409);
    expect(calls).toEqual([]);
  });

  it("writes only records that start with ZZ- and sends an existing value back unchanged", async () => {
    await connect();
    const r = await post({ confirm: "write", company: "NEW1" });
    expect(r.status).toBe(200);
    expect(r.body.shapes.map((s: any) => [s.shape, s.ok])).toEqual([["list", true], ["header_lines", true], ["single", true]]);
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts.length).toBeGreaterThanOrEqual(3);
    for (const c of posts) expect(String(Object.values(c.body ?? {})[0])).toMatch(/^ZZ-/);
    const patches = calls.filter((c) => c.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(patches[0].body).toEqual({ CustomerAccountNumberSequence: "Seq1" });
    expect(patches[0].path).toBe("/data/CustomerParameters(dataAreaId='NEW1')?cross-company=true");
  });
});
