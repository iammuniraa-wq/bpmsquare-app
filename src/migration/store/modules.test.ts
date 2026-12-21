import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { memoryModuleStore } from "../modules/store";
import { memoryStore, newMemoryWorld } from "./memory";
import { supabaseStore } from "./supabase";
import { supabaseModuleStore } from "./modules";
import { createFakeDb } from "./test/fakeDb";
import { makeClock } from "./test/contract";

const seal = (s: string): string => `enc:${Buffer.from(s, "utf8").toString("base64")}`;
const unseal = (s: string): string => Buffer.from(s.slice(4), "base64").toString("utf8");
const proj = { name: "P", kind: "full" as const, source_type: "fo" as const, target_type: "fo" as const, access: "files" as const, options: {}, created_by: null, cutover: null };

type Make = () => Promise<{ a: ReturnType<typeof memoryModuleStore>; b: ReturnType<typeof memoryModuleStore>; project: string }>;

function suite(name: string, make: Make): void {
  describe(`ModuleStore: ${name}`, () => {
    it("keeps files, answers and steps of a project, and an answer is replaced by key", async () => {
      const { a, project } = await make();
      await a.saveFile(project, { name: "frd.pdf", kind: "requirements", size: 10, module: null, step: null, row_count: 0, columns: [], summary: { pages: 3 } }, "u");
      await a.saveFile(project, { name: "frd.pdf", kind: "requirements", size: 12, module: null, step: null, row_count: 0, columns: [], summary: {} }, "u");
      expect(await a.files(project)).toHaveLength(1);
      await a.saveAnswer(project, "ar", { key: "multi", value: "Yes", source: { kind: "user" } }, "u");
      await a.saveAnswer(project, "ar", { key: "multi", value: "No", source: { kind: "data", file: "c.xlsx", column: "Currency", note: "n" } }, "u");
      expect(await a.answers(project, "ar")).toMatchObject([{ key: "multi", value: "No" }]);
      await a.saveStep(project, "ar", "wf", { extra: { ticks: { customer: { by: "u", at: "2026-12-20T00:00:00Z" } } } });
      expect((await a.step(project, "ar", "wf"))?.extra.ticks?.customer.by).toBe("u");
      expect(await a.step(project, "ar", "zzz")).toBeNull();
    });

    it("removes the answers a file gave, and only those", async () => {
      const { a, project } = await make();
      await a.saveAnswer(project, "ar", { key: "multi", value: "Yes", source: { kind: "data", file: "c.xlsx", column: "Currency", note: "n" } }, "u");
      await a.saveAnswer(project, "ar", { key: "credit", value: "No", source: { kind: "user" } }, "u");
      await a.deleteAnswersOfFile(project, "c.xlsx");
      expect((await a.answers(project, "ar")).map((x) => x.key)).toEqual(["credit"]);
    });

    it("holds the rows of an entity step and clears them", async () => {
      const { a, project } = await make();
      await a.putRows(project, "ar", "mop", { file_name: "m.csv", columns: ["A"], rows: [{ A: "1" }, { A: "2" }] });
      expect(await a.rows(project, "ar", "mop")).toEqual([{ A: "1" }, { A: "2" }]);
      expect(await a.step(project, "ar", "mop")).toMatchObject({ file_name: "m.csv", row_count: 2 });
      await a.clearStep(project, "ar", "mop");
      expect(await a.rows(project, "ar", "mop")).toEqual([]);
      expect(await a.step(project, "ar", "mop")).toMatchObject({ file_name: null, row_count: 0 });
    });

    it("refuses a project of another workspace for every call", async () => {
      const { b, project } = await make();
      await expect(b.files(project)).rejects.toThrow();
      await expect(b.saveAnswer(project, "ar", { key: "multi", value: "Yes", source: { kind: "user" } }, "u")).rejects.toThrow();
      await expect(b.putRows(project, "ar", "mop", { file_name: "m", columns: [], rows: [] })).rejects.toThrow();
      await expect(b.saveStep(project, "ar", "wf", {})).rejects.toThrow();
    });
  });
}

suite("memory", async () => {
  const world = newMemoryWorld();
  const clock = makeClock();
  const sa = memoryStore("tenant-a", { world, now: clock.now });
  const sb = memoryStore("tenant-b", { world, now: clock.now });
  const p = await sa.createProject(proj);
  return { a: memoryModuleStore(sa, clock.now), b: memoryModuleStore(sb, clock.now), project: p.id };
});

const supa = async () => {
  const clock = makeClock();
  const fake = createFakeDb({ now: clock.now });
  const db = fake.client as unknown as SupabaseClient;
  const p = await supabaseStore(db, "tenant-a", { seal, unseal, now: clock.now }).createProject(proj);
  const make = (t: string) => supabaseModuleStore(db, t, { seal, unseal, now: clock.now });
  return { fake, a: make("tenant-a"), b: make("tenant-b"), project: p.id };
};
suite("supabase (fake PostgREST)", supa);

describe("supabase module store", () => {
  it("seals the rows, and every request names the workspace and the project", async () => {
    const { fake, a, project } = await supa();
    await a.putRows(project, "ar", "mop", { file_name: "m.csv", columns: ["A"], rows: [{ A: "Secret Ltd" }] });
    expect(JSON.stringify(fake.data.dm_module_steps)).not.toContain("Secret Ltd");
    await a.files(project);
    await a.answers(project, "ar");
    expect(fake.data.dm_module_steps.every((r) => r.tenant_id === "tenant-a" && r.project_id === project)).toBe(true);
    for (const e of fake.log.filter((x) => x.table.startsWith("dm_module_") && x.op !== "upsert")) {
      expect(e.eq.tenant_id, `${e.table} ${e.op}`).toBe("tenant-a");
      expect(e.eq.project_id ?? "n/a").toBe(project);
    }
  });

  it("does not list the sealed rows when it lists a module's steps", async () => {
    const { fake, a, project } = await supa();
    await a.putRows(project, "ar", "mop", { file_name: "m.csv", columns: ["A"], rows: [{ A: "x" }] });
    fake.log.length = 0;
    await a.steps(project, "ar");
    expect(fake.log.filter((x) => x.table === "dm_module_steps").every((x) => !x.selectCols.includes("rows_sealed") && x.selectCols !== "*")).toBe(true);
  });

  it("seals what was read from D365, and every request of the building names the workspace and the project", async () => {
    const { fake, a, project } = await supa();
    await a.putSource(project, "ar", "mop", { rows: [{ Name: "Secret Ltd" }], count: 1 });
    await a.putThere(project, "ar", "mop", "test:NEW1", [{ Name: "Hidden Co" }]);
    await a.putDecision(project, "ar", "pp", { value: "One", detail: null }, "u");
    await a.putLater(project, "gl", "history", "u");
    await a.evidences(project);
    await a.decisions(project);
    await a.pending(project);
    const dump = JSON.stringify(fake.data.dm_module_steps);
    expect(dump).not.toContain("Secret Ltd");
    expect(dump).not.toContain("Hidden Co");
    for (const e of fake.log.filter((x) => x.table.startsWith("dm_module_") && x.op !== "upsert")) {
      expect(e.eq.tenant_id, `${e.table} ${e.op} ${e.selectCols}`).toBe("tenant-a");
      expect(e.eq.project_id ?? "n/a", `${e.table} ${e.op}`).toBe(project);
    }
    expect(fake.log.filter((x) => x.op === "upsert").every((x) => x.tenants.every((t) => t === "tenant-a") && x.projects.every((p) => p === project))).toBe(true);
  });

  it("says 0287 is pending while its columns are missing, and keeps every older call working", async () => {
    const clock = makeClock();
    const fake = createFakeDb({ now: clock.now, without: ["detail", "later_at", "source_sealed", "source_at", "source_count", "there_sealed", "there_at"] });
    const db = fake.client as unknown as SupabaseClient;
    const p = await supabaseStore(db, "tenant-a", { seal, unseal, now: clock.now }).createProject(proj);
    const a = supabaseModuleStore(db, "tenant-a", { seal, unseal, now: clock.now });
    expect(await a.pending(p.id)).toBe("0287");
    await a.saveAnswer(p.id, "ar", { key: "multi", value: "Yes", source: { kind: "user" } }, "u");
    await a.saveStep(p.id, "ar", "mop", { status: "done" });
    expect((await a.answers(p.id, "ar")).map((x) => x.key)).toEqual(["multi"]);
    expect(await a.steps(p.id, "ar")).toHaveLength(1);
    await expect(a.evidences(p.id)).rejects.toMatchObject({ code: "42703" });
  });

  it("raises a missing-table error when the update has not been run", async () => {
    const clock = makeClock();
    const fake = createFakeDb({ now: clock.now, missing: "42P01" });
    const store = supabaseModuleStore(fake.client as unknown as SupabaseClient, "tenant-a", { seal, unseal, now: clock.now });
    await expect(store.files("00000000-0000-0000-0000-000000000000")).rejects.toThrow();
  });
});
