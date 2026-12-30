import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OnlineError } from "../contract";
import { loadBuilding } from "../modules/buildInput";
import { MODULES } from "../modules/defs";
import type { StepDef } from "../modules/types";
import { buildingWorld, type BuildingWorld } from "./buildingHarness";
import { openRows, planReading, readingItems } from "./evidence";
import { tick } from "./tick";

const SRC_ROWS = [{ Name: "CASH", dataAreaId: "SRC" }, { Name: "BANK", dataAreaId: "SRC" }];
const MOP = /CustomerPaymentMethods/;

async function started(): Promise<BuildingWorld> {
  const w = await buildingWorld();
  w.d365.sets.set("CustomerPaymentMethods", SRC_ROWS.map((r) => ({ ...r })));
  await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
  return w;
}
const view = (w: BuildingWorld) => loadBuilding({ store: w.store, modules: w.modules, now: () => w.clock.now }, w.project);

describe("the reading jobs", () => {
  it("keep the source rows and what each target company holds, and say when the reading is done", async () => {
    const w = await started();
    await tick(w.deps, w.project.id, 600_000);
    const ev = (await w.modules.evidences(w.project.id))["ar:mop"];
    expect(ev.source?.map((r) => r.Name)).toEqual(["CASH", "BANK"]);
    expect(ev.source_count).toBe(2);
    expect(ev.there["test:NEW1"].count).toBe(0);
    const b = await view(w);
    expect(b.reading.state).toBe("done");
    expect(b.reading.done).toBe(b.reading.lists);
  });

  it("never write to D365", async () => {
    const w = await started();
    await tick(w.deps, w.project.id, 600_000);
    expect(w.d365.calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("read nothing from a target company when the source list is empty", async () => {
    const w = await started();
    await tick(w.deps, w.project.id, 600_000);
    const mine = w.d365.calls.filter((c) => /PaymentDays/.test(c.path));
    expect(mine.some((c) => decodeURIComponent(c.path).includes("'SRC'"))).toBe(true);
    expect(mine.some((c) => decodeURIComponent(c.path).includes("'NEW1'"))).toBe(false);
    expect((await w.modules.evidences(w.project.id))["ar:payd"].there).toEqual({});
  });

  it("wait when D365 asks, keep the phase they were in, and finish once the time has passed", async () => {
    const w = await started();
    let slow = true;
    w.d365.before = (_m, path) => {
      if (slow && MOP.test(path) && decodeURIComponent(path).includes("'SRC'")) {
        slow = false;
        throw new OnlineError("Too many requests", 429, true, 20);
      }
    };
    await tick(w.deps, w.project.id, 600_000);
    let b = await view(w);
    expect(b.reading.state).toBe("waiting");
    expect(b.reading.wait_s).toBe(20);
    expect((await w.modules.evidences(w.project.id))["ar:mop"]?.source ?? null).toBeNull();
    const job = (await w.store.jobs(w.project.id)).find((j) => j.status === "queued");
    expect(job?.state).toMatchObject({ module: "ar", step: "mop", phase: "source" });
    w.clock.now = new Date(w.clock.now.getTime() + 25_000);
    await tick(w.deps, w.project.id, 600_000);
    b = await view(w);
    expect(b.reading.state).toBe("done");
    expect((await w.modules.evidences(w.project.id))["ar:mop"].source).toHaveLength(2);
  });

  it("keep a list D365 refuses as unread, and not as an empty one", async () => {
    const w = await started();
    w.d365.before = (_m, path) => {
      if (MOP.test(path)) throw new OnlineError("No right to read this list", 403);
    };
    await tick(w.deps, w.project.id, 600_000);
    const row = await w.modules.step(w.project.id, "ar", "mop");
    expect(row?.extra.list).toMatchObject({ found: false, message: "D365 did not give this list: No right to read this list" });
    expect((await w.modules.evidences(w.project.id))["ar:mop"]?.source ?? null).toBeNull();
    const b = await view(w);
    expect(b.reading.state).toBe("done");
    const label = b.defs.find((d) => d.id === "ar")!.steps.find((s) => s.id === "mop")!.label;
    expect(b.reading.not_given).toContain(label);
    expect(b.reading.failed).toBe(b.reading.not_given?.length);
    const item = b.picture.items.find((i) => i.id === "ar:mop")!;
    expect(item).toMatchObject({ unread: true, note: "D365 did not give this list: No right to read this list" });
  });

  it("name the list in the reading line when D365 refuses it", async () => {
    const w = await buildingWorld();
    w.d365.before = () => {
      throw new OnlineError("No right to read this list", 403);
    };
    const defs = MODULES.filter((d) => d.id === "ar").map((d) => ({ ...d, steps: d.steps.filter((s) => s.id === "mop") }));
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString(), defs });
    await tick(w.deps, w.project.id, 600_000);
    const b = await view(w);
    expect(b.reading.message).toBe(`${defs[0].steps[0].label}: D365 did not give this list: No right to read this list`);
  });
});

describe("an entity with other names", () => {
  const mop = MODULES.find((m) => m.id === "ar")!.steps.find((s) => s.id === "mop") as Extract<StepDef, { kind: "entity" }>;
  const kept = mop.entity;
  beforeAll(() => { mop.entity = { ...kept, public: "First", alt: ["Second", "Third"] }; });
  afterAll(() => { mop.entity = kept; });
  const META = /Metadata\/PublicEntities\('(\w+)'\)/;
  const onlyMop = async (w: BuildingWorld) => {
    const defs = MODULES.filter((d) => d.id === "ar").map((d) => ({ ...d, steps: d.steps.filter((s) => s.id === "mop") }));
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString(), defs });
  };

  async function run(answers: (name: string) => number | null): Promise<{ w: BuildingWorld; asked: string[] }> {
    const w = await buildingWorld();
    w.d365.sets.set("CustomerPaymentMethods", SRC_ROWS.map((r) => ({ ...r })));
    const asked: string[] = [];
    w.d365.before = (_m, path) => {
      const name = META.exec(decodeURIComponent(path))?.[1];
      if (!name) return;
      asked.push(name);
      const status = answers(name);
      if (status) throw new OnlineError("Not found", status, status === 429, status === 429 ? 20 : undefined);
    };
    await onlyMop(w);
    await tick(w.deps, w.project.id, 600_000);
    return { w, asked };
  }

  it("tries the next name when D365 does not know one, and keeps the name that answered", async () => {
    const { w, asked } = await run((n) => (n === "First" ? 404 : null));
    expect(asked.slice(0, 2)).toEqual(["First", "Second"]);
    const row = await w.modules.step(w.project.id, "ar", "mop");
    expect(row?.extra.entity).toBe("Second");
    expect(row?.extra.list?.found).toBe(true);
  });

  it("names every name when D365 knows none", async () => {
    const { w, asked } = await run(() => 404);
    expect(asked).toEqual(["First", "Second", "Third"]);
    expect((await w.modules.step(w.project.id, "ar", "mop"))?.extra.list).toMatchObject({ found: false, message: "D365 knows none of these names: First, Second, Third." });
  });

  it("waits when D365 asks and resumes at the same name", async () => {
    let slow = true;
    const { w, asked } = await run((n) => {
      if (n === "First") return 404;
      if (n === "Second" && slow) { slow = false; return 429; }
      return null;
    });
    w.clock.now = new Date(w.clock.now.getTime() + 25_000);
    await tick(w.deps, w.project.id, 600_000);
    expect(asked).toEqual(["First", "Second", "Second"]);
    expect((await w.modules.step(w.project.id, "ar", "mop"))?.extra.entity).toBe("Second");
  });
});

describe("an assisted by-hand item", () => {
  const lines = async (w: BuildingWorld) => (await view(w)).hand;
  const found = async (w: BuildingWorld, step: string, item: string) => (await w.modules.step(w.project.id, step.split(":")[0], step.split(":")[1]))?.extra.assist?.[item];

  it("is read on the source and on every target, and ticked by the cockpit when the check proves it", async () => {
    const w = await buildingWorld({ targets: ["NEW1", "NEW2"] });
    w.d365.sets.set("NumberSequencesReferences", [
      { ScopeValue: "SRC", DataTypeName: "CustAccount", NumberSequenceCode: "A" },
      { ScopeValue: "NEW1", DataTypeName: "CustAccount", NumberSequenceCode: "B" },
      { ScopeValue: "NEW2", DataTypeName: "CustAccount", NumberSequenceCode: "C" },
    ]);
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    expect(await found(w, "gl:glhand", "seqcodes")).toMatchObject({ source: 1, target: 2, ok: true, missing: [] });
    expect((await lines(w)).find((h) => h.item === "seqcodes")).toMatchObject({ done: true, by: null });
    expect(w.d365.calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("is left open and names what is missing, and loses its tick when the check fails later", async () => {
    const w = await buildingWorld({ targets: ["NEW1", "NEW2"] });
    const rows = [{ ScopeValue: "SRC", DataTypeName: "CustAccount", NumberSequenceCode: "A" }, { ScopeValue: "NEW1", DataTypeName: "CustAccount", NumberSequenceCode: "B" }, { ScopeValue: "NEW2", DataTypeName: "CustAccount", NumberSequenceCode: "" }];
    w.d365.sets.set("NumberSequencesReferences", rows);
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    expect(await found(w, "gl:glhand", "seqcodes")).toMatchObject({ ok: false, missing: ["NEW2 · CustAccount"] });
    expect((await lines(w)).find((h) => h.item === "seqcodes")?.done).toBe(false);
  });
});

describe("an HR copy reads only current employments", () => {
  const emp = (n: string, end: string | null) => ({ PersonnelNumber: n, LegalEntityId: "SRC", EmploymentStartDate: "2020-01-01T00:00:00Z", EmploymentEndDate: end, WorkerType: "Employee" });

  it("keeps a row whose end date is empty, today or later, or D365's never-ending date, and drops an ended one", () => {
    const rows = [emp("E1", null), emp("E2", "2154-12-31T23:59:59Z"), emp("E3", "9999-12-31"), emp("E4", "2027-03-31T00:00:00Z"), emp("E5", "2026-12-29T00:00:00Z"), emp("E6", "2026-12-28T00:00:00Z"), emp("E7", "2019-05-31T00:00:00Z"), emp("E8", ""), emp("E9", "1900-01-01T00:00:00Z")];
    expect(openRows(rows, "EmploymentEndDate", "2026-12-29").map((r) => r.PersonnelNumber)).toEqual(["E1", "E2", "E3", "E4", "E5", "E8", "E9"]);
  });

  it("stores and counts only the open employments of the source", async () => {
    const w = await buildingWorld();
    w.d365.sets.set("CustomerPaymentMethods", SRC_ROWS.map((r) => ({ ...r })));
    const today = w.clock.now.toISOString().slice(0, 10);
    const past = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}T00:00:00Z`;
    const future = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}T00:00:00Z`;
    w.d365.sets.set("Employments", [emp("OPEN", null), emp("NEVER", "2154-12-31T23:59:59Z"), emp("LATER", future), emp("LEFT", past)]);
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    const ev = (await w.modules.evidences(w.project.id))["hr:emp"];
    expect(ev.source?.map((r) => r.PersonnelNumber).sort()).toEqual(["LATER", "NEVER", "OPEN"]);
    expect(ev.source_count).toBe(3);
  });

  it("is declared on the employment step only", () => {
    const steps = MODULES.flatMap((m) => m.steps.filter((s): s is Extract<StepDef, { kind: "entity" }> => s.kind === "entity" && !!s.entity.openOnly).map((s) => `${m.id}:${s.id}:${s.entity.openOnly}`));
    expect(steps).toEqual(["hr:emp:EmploymentEndDate"]);
  });
});

describe("reading one floor", () => {
  it("plans only the lists of the floors asked for, the fixed asset locations among them", () => {
    const all = readingItems();
    const fa = readingItems(undefined, ["fa"]);
    expect(fa.length).toBeGreaterThan(0);
    expect(fa.length).toBeLessThan(all.length);
    expect(fa.every((i) => i.module === "fa")).toBe(true);
    expect(fa.map((i) => i.step)).toEqual(expect.arrayContaining(["loc", "cond", "asset"]));
  });
});
