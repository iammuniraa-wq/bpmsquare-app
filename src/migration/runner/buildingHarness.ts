import type { OnlineClient, ProjectRow, Scalar } from "../contract";
import { OnlineError } from "../contract";
import { memoryModuleStore } from "../modules/store";
import type { ModuleStore } from "../modules/store";
import { foTarget } from "../targets/fo";
import { memoryStore, newMemoryWorld, type MemoryStore, type MemoryWorld } from "../store/memory";
import type { RunnerDeps } from "./deps";

// Test doubles for the building's jobs: one fake D365 that holds lists in memory and answers the requests the real adapter makes. Nothing here is used by the product.

export type Rec = Record<string, Scalar>;
export type FakeD365 = {
  /** The lists by collection name. A record carries its dataAreaId when it is of one company. */
  sets: Map<string, Rec[]>;
  calls: { method: string; path: string; body?: Record<string, unknown> }[];
  /** Called before every request; throw to simulate the network or D365. */
  before: ((method: string, path: string, n: number) => void) | null;
  /** After this many successful POSTs the answer is lost: the record is stored, then the request fails. */
  loseAnswerOnPost: number | null;
  refuse: ((method: string, set: string, body: Record<string, unknown>) => { status: number; message: string } | null) | null;
  client(): OnlineClient;
};

const setOf = (path: string): string => /\/data\/([A-Za-z0-9_]+)/.exec(path)?.[1] ?? "";
const decoded = (path: string): string => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

export function fakeD365(): FakeD365 {
  const sets = new Map<string, Rec[]>();
  const f: FakeD365 = {
    sets, calls: [], before: null, loseAnswerOnPost: null, refuse: null,
    client() {
      let n = 0;
      const go = async (method: string, path: string, body?: Record<string, unknown>): Promise<unknown> => {
        n += 1;
        f.calls.push({ method, path, body });
        f.before?.(method, path, n);
        const set = setOf(path);
        const rows = sets.get(set) ?? (sets.set(set, []), sets.get(set) as Rec[]);
        if (method === "GET") {
          const text = decoded(path);
          const co = /dataAreaId eq '([^']+)'/.exec(text)?.[1] ?? null;
          const field = /([A-Za-z]+) eq '([^']+)'/.exec(text.replace(/dataAreaId eq '[^']+'/, ""));
          let out = co ? rows.filter((r) => r.dataAreaId === co) : rows;
          const keyTerms = [...text.matchAll(/\(?([A-Za-z]+) eq '([^']*)'/g)].filter((m) => m[1] !== "dataAreaId");
          if (keyTerms.length && /\$filter/.test(text) && /\bor\b|\band\b/.test(text.split("$filter=")[1] ?? "")) {
            out = out.filter((r) => keyTerms.some((m) => String(r[m[1]] ?? "").toLowerCase() === m[2].toLowerCase()));
          } else if (field && !co) out = out.filter((r) => String(r[field[1]] ?? "") === field[2]);
          return { value: out.map((r) => ({ ...r })) };
        }
        const why = f.refuse?.(method, set, body ?? {});
        if (why) throw new OnlineError(why.message, why.status);
        if (method === "POST") {
          rows.push({ ...(body as Rec) });
          if (f.loseAnswerOnPost !== null && rows.length >= f.loseAnswerOnPost) {
            f.loseAnswerOnPost = null;
            throw new OnlineError("The request timed out", 504, true);
          }
          return {};
        }
        const key = /\(([^)]*)\)/.exec(decoded(path))?.[1] ?? "";
        const pairs = Object.fromEntries(key.split(",").map((p) => [p.split("=")[0], p.split("=").slice(1).join("=").replace(/^'|'$/g, "").replace(/''/g, "'")]));
        const hit = rows.find((r) => Object.entries(pairs).every(([k, v]) => String(r[k] ?? "").toLowerCase() === v.toLowerCase()));
        if (hit) Object.assign(hit, body);
        return {};
      };
      return {
        product: "fo", base: "https://x", get: (p: string) => go("GET", p), post: (p: string, b: Record<string, unknown>) => go("POST", p, b), patch: (p: string, b: Record<string, unknown>) => go("PATCH", p, b),
        putBytes: async () => undefined, getBytes: async () => new Uint8Array(),
      } as unknown as OnlineClient;
    },
  };
  return f;
}

export type BuildingWorld = {
  world: MemoryWorld; store: MemoryStore; modules: ModuleStore; deps: RunnerDeps; d365: FakeD365; /** The live system when the project has its own: a second state, so a live load never sees what the test load wrote. */ d365Live: FakeD365; /** The test system: the same object as `d365` unless the source is another D365. */ d365Target: FakeD365; project: ProjectRow; clock: { now: Date };
};

/** A copy project: company SRC copied to NEW1, source and test system connected. */
export async function buildingWorld(o: { start?: "copy" | "fresh" | "move"; targets?: string[]; /** The source is another D365 than the new system. */ otherSource?: boolean } = {}): Promise<BuildingWorld> {
  const world = newMemoryWorld();
  const clock = { now: new Date("2026-12-21T10:00:00Z") };
  const store = memoryStore("tenant-a", { world, now: () => clock.now });
  const modules = memoryModuleStore(store, () => clock.now);
  const d365 = fakeD365();
  const d365Live = fakeD365();
  const d365Source = o.otherSource ? fakeD365() : d365;
  const targets = (o.targets ?? ["NEW1"]).map((code) => ({ code, name: `Company ${code}`, currency: "AED" }));
  const project = await store.createProject({
    name: "Test", kind: "copy", source_type: "fo", target_type: "fo", access: "online", created_by: "user-1", cutover: "2026-12-31",
    options: { copy_company: "SRC", copy_targets: targets, start: o.start ?? "copy" },
  } as never);
  const system = { product: "fo" as const, config: { url: o.otherSource ? "https://target.operations.dynamics.com" : "https://x.operations.dynamics.com", directory_id: "d", client_id: "c" }, secrets: "sealed:{}", status: "ok" as const, info: { companies: [{ code: "SRC", name: "Source", currency: "AED" }] } };
  await store.saveSystem(project.id, "source", { ...system, config: { ...system.config, url: "https://x.operations.dynamics.com" } });
  await store.saveSystem(project.id, "target_test", { ...system, info: { companies: targets } });
  await store.saveSystem(project.id, "target_live", { ...system, info: { companies: targets } });
  const deps = { store, modules, bridgePacks: {}, onlinePacks: {}, targets: { fo: foTarget }, now: () => clock.now, client: async (sys: { role: string }) => (sys.role === "target_live" ? d365Live.client() : sys.role === "source" ? d365Source.client() : d365.client()) } as unknown as RunnerDeps;
  return { world, store, modules, deps, d365: d365Source, d365Live, d365Target: d365, project, clock };
}
