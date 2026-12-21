import { describe, expect, it } from "vitest";
import { planChanges, type LineValues, type PlanChange, type PlanLine, type PlannedPiece } from "./requirementPlan";

const line = (id: string, qty: number, over: Partial<PlanLine> = {}): PlanLine => ({ id, sku: "W1", qty, plan_date: null, table_ref: null, bay_ref: null, status: "draft", from_plan: false, ...over });
const on = (plan_date: string, table: string | null, n = 1, sku = "W1"): PlannedPiece[] => Array.from({ length: n }, () => ({ sku, plan_date, table, bay: table ? "BAY-3" : null }));
const items = new Map([["W1", 8]]);

let made = 0;
/** The lines after the changes, the way the database would hold them; fails when two open lines share a place on the way. */
function apply(lines: readonly PlanLine[], changes: readonly PlanChange[]): PlanLine[] {
  const now = new Map(lines.map((l) => [l.id, { ...l }]));
  const check = () => {
    const keys = [...now.values()].filter((l) => l.status !== "sent").map((l) => `${l.sku}|${l.table_ref}|${l.bay_ref}|${l.plan_date}`);
    expect(new Set(keys).size).toBe(keys.length);
  };
  for (const c of changes) {
    if (c.kind === "delete") now.delete(c.id);
    else if (c.kind === "update") now.set(c.id, { ...(now.get(c.id) as PlanLine), ...c.set });
    else { const id = `new${++made}`; now.set(id, { id, sku: c.sku, status: "draft", ...(c.set as LineValues) }); }
    check();
  }
  return [...now.values()];
}
const run = (lines: PlanLine[], pieces: PlannedPiece[], pc: ReadonlyMap<string, number> = items) => { const r = planChanges(lines, pieces, pc); return { ...r, after: apply(lines, r.changes) }; };
const total = (l: readonly PlanLine[]) => l.reduce((a, x) => a + x.qty, 0);
const brief = (l: readonly PlanLine[]) => l.map((x) => `${x.qty}@${x.table_ref ?? "-"}/${x.plan_date ?? "-"}${x.from_plan ? "" : "*"}${x.status === "sent" ? "!" : ""}`).sort();

describe("the plan writes the item requirements", () => {
  it("gives each table and day a line and leaves what is not planned on the person's line", () => {
    const r = run([line("a", 8)], [...on("2026-12-22", "T301A", 2), ...on("2026-12-23", "T301A")]);
    expect(brief(r.after)).toEqual(["1@T301A/2026-12-23", "2@T301A/2026-12-22", "5@-/-*"]);
    expect(r.after.find((l) => l.id === "a")).toMatchObject({ qty: 5, from_plan: false });
  });
  it("uses the person's line for the plan when everything is planned", () => {
    const r = run([line("a", 2)], on("2026-12-22", "T301A", 2));
    expect(r.changes).toEqual([{ kind: "update", id: "a", sku: "W1", set: { qty: 2, plan_date: "2026-12-22", table_ref: "T301A", bay_ref: "BAY-3", from_plan: true } }]);
  });
  it("changes nothing the second time", () => {
    const pieces = [...on("2026-12-22", "T301A", 2), ...on("2026-12-24", "T414B", 3)];
    const first = run([line("a", 8)], pieces);
    expect(run(first.after, pieces).changes).toEqual([]);
  });
  it("keeps the demand when pieces move, are taken off, or all come off", () => {
    let now = run([line("a", 8)], [...on("2026-12-22", "T301A", 3), ...on("2026-12-23", "T302A", 2)]).after;
    for (const pieces of [[...on("2026-12-23", "T301A", 3), ...on("2026-12-22", "T302A", 2)], on("2026-12-22", "T302A", 8), on("2026-12-29", "T302A", 1), []]) {
      now = run(now, pieces).after;
      expect(total(now)).toBe(8);
      expect(total(now.filter((l) => l.from_plan))).toBe(pieces.length);
    }
    expect(brief(now)).toEqual(["8@-/-*"]);
  });
  it("swaps two tables without two lines on one place in between", () => {
    const now = run([line("a", 2)], [...on("2026-12-22", "T301A"), ...on("2026-12-23", "T302A")]).after;
    expect(brief(run(now, [...on("2026-12-23", "T301A"), ...on("2026-12-22", "T302A")]).after)).toEqual(["1@T301A/2026-12-23", "1@T302A/2026-12-22"]);
  });
  it("leaves items the plan never touched as they are, however a person split them", () => {
    expect(planChanges([line("a", 3, { table_ref: "T1" }), line("b", 5)], [], items)).toEqual({ changes: [], moved: [] });
  });
  it("makes a line for a mould that has no D365 table yet, with the day only", () => {
    expect(brief(run([line("a", 1)], on("2026-12-22", null)).after)).toEqual(["1@-/2026-12-22"]);
  });
  it("makes no line for an item that is not on the list yet", () => {
    expect(planChanges([], on("2026-12-22", "T301A", 2), items)).toEqual({ changes: [], moved: [] });
  });
});

describe("a sent line is never touched and never asked for twice", () => {
  const sent = line("s", 2, { status: "sent", from_plan: true, plan_date: "2026-12-22", table_ref: "T301A", bay_ref: "BAY-3" });
  it("counts the sent pieces where they stand", () => {
    const r = run([sent, line("a", 6)], [...on("2026-12-22", "T301A", 2), ...on("2026-12-23", "T301A", 1)]);
    expect(brief(r.after)).toEqual(["1@T301A/2026-12-23", "2@T301A/2026-12-22!", "5@-/-*"]);
    expect(r.moved).toEqual([]);
  });
  it("opens a second line for a piece added later on the same table and day", () => {
    expect(brief(run([sent, line("a", 6)], on("2026-12-22", "T301A", 3)).after)).toEqual(["1@T301A/2026-12-22", "2@T301A/2026-12-22!", "5@-/-*"]);
  });
  it("names a sent line whose pieces moved, and does not order them again", () => {
    const r = run([sent, line("a", 6)], on("2026-12-29", "T302A", 2));
    expect(r.moved).toEqual(["s"]);
    expect(r.changes).toEqual([]);
  });
  it("names it when its pieces came off the plan", () => {
    expect(planChanges([sent], [], items)).toEqual({ changes: [], moved: ["s"] });
  });
  it("does not go over the item's pieces when a line without a table was sent by hand", () => {
    const byHand = line("s", 8, { status: "sent" });
    expect(run([byHand], on("2026-12-22", "T301A", 3)).changes).toEqual([]);
  });
});
