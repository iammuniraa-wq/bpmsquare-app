import { describe, expect, it } from "vitest";
import type { CompanyFacts, TargetFacts } from "../contract";
import { LEVELS, LEVEL_BY_ID, allProbes, levelRows, levelStatus, lockReason, prereqBlock, prereqRows, type PrereqInput } from "./build";
import { compareRecords, summarise, toSend } from "./existing";
import { MODULE_BY_ID } from "./defs";
import { nextPush, pushItems, pushLock } from "./push";
import type { Context } from "./engine";
import type { Answer, StepRow } from "./types";
import { blankStep } from "./store";

const co = (o: Partial<CompanyFacts> = {}): CompanyFacts => ({ exists: true, currency: "SAR", country: "SAU", chart: "PCBS", calendar: true, sequences: ["Customer account", "Free text invoice", "Customer payment journal"], probes: {}, ...o });
const facts = (companies: Record<string, CompanyFacts>, dims: TargetFacts["dimensions"] = { ledger: ["MainAccount", "Department"], fallback: ["Department", "CostCenter"] }): TargetFacts => ({ companies, dimensions: dims });
const input = (o: Partial<PrereqInput> = {}): PrereqInput => ({
  connected: true, connectionNote: null, companies: [{ code: "PCBC", name: "PCBC", currency: "SAR", created: false }], facts: facts({ PCBC: co() }), sequences: ["Customer account"], dimensionOrder: null, ...o,
});
const state = (rows: ReturnType<typeof prereqRows>, id: string) => rows.find((r) => r.id === id)?.state;

describe("prerequisites", () => {
  it("is all ok for a ready company, and does not block", () => {
    const rows = prereqRows(input());
    expect(rows.map((r) => r.state)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
    expect(prereqBlock(rows)).toBeNull();
  });
  it("stops with one row when there is no connection", () => {
    const rows = prereqRows(input({ connected: false, connectionNote: "Not connected" }));
    expect(rows).toHaveLength(1);
    expect(prereqBlock(rows)).toContain("connection");
  });
  it("a missing company blocks, one the cockpit makes does not", () => {
    expect(prereqBlock(prereqRows(input({ facts: facts({ PCBC: co({ exists: false }) }) })))).toContain("company");
    const made = prereqRows(input({ facts: facts({ PCBC: co({ exists: false }) }), companies: [{ code: "PCBC", name: "PCBC", currency: "SAR", created: true }] }));
    expect(state(made, "company")).toBe("creates");
    expect(prereqBlock(made.filter((r) => r.id === "company"))).toBeNull();
  });
  it("a different currency is a choice, not a block", () => {
    const rows = prereqRows(input({ facts: facts({ PCBC: co({ currency: "USD" }) }) }));
    expect(state(rows, "currency")).toBe("decide");
    expect(prereqBlock(rows)).toBeNull();
  });
  it("a missing ledger calendar or number sequence blocks; an unreadable one only warns", () => {
    expect(state(prereqRows(input({ facts: facts({ PCBC: co({ calendar: false }) }) })), "ledger")).toBe("missing");
    expect(state(prereqRows(input({ facts: facts({ PCBC: co({ calendar: null }) }) })), "ledger")).toBe("unread");
    expect(state(prereqRows(input({ sequences: ["Vendor account"] })), "sequences")).toBe("missing");
    expect(state(prereqRows(input({ facts: facts({ PCBC: co({ sequences: null }) }) })), "sequences")).toBe("unread");
  });
  it("warns, never blocks, when the dimension order differs from the requirements", () => {
    const rows = prereqRows(input({ dimensionOrder: "CostCenter-Department" }));
    expect(state(rows, "dimensions")).toBe("decide");
    expect(prereqBlock(rows)).toBeNull();
    expect(state(prereqRows(input({ dimensionOrder: "Department-CostCenter" })), "dimensions")).toBe("ok");
    expect(state(prereqRows(input({ facts: facts({ PCBC: co() }, { ledger: null, fallback: null }) })), "dimensions")).toBe("missing");
  });
  it("names every target company that fails", () => {
    const rows = prereqRows(input({ companies: [{ code: "PCBC", name: "", currency: "SAR", created: false }, { code: "PCBT", name: "", currency: "SAR", created: false }], facts: facts({ PCBC: co(), PCBT: co({ exists: false }) }) }));
    expect(rows.find((r) => r.id === "company")?.detail).toBe("PCBT");
  });
});

describe("build order levels", () => {
  it("lists the five levels bottom up with unique probes", () => {
    expect(LEVELS.map((l) => l.id)).toEqual(["L1", "L2", "L3", "L4", "L5"]);
    const ids = allProbes().map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("folds the probes of a level, per company", () => {
    const l = LEVEL_BY_ID.L2;
    const rows = levelRows(l, facts({ A: co({ probes: { coa: 1, dim: 1, jrn: 1 } }), B: co({ probes: { coa: 1, dim: 1, jrn: 0 } }) }), ["A", "B"]);
    expect(rows.map((r) => r.state)).toEqual(["ok", "ok", "missing"]);
    expect(rows[2].detail).toBe("Missing in B");
    expect(levelRows(l, facts({ A: co({ probes: { coa: null } }) }), ["A"])[0].state).toBe("unread");
    expect(levelRows(l, null, ["A"]).every((r) => r.state === "unread")).toBe(true);
  });
  it("a level is done when D365 has it or the user says so; a level with nothing built says so", () => {
    const l2 = LEVEL_BY_ID.L2;
    expect(levelStatus(l2, [{ id: "x", label: "x", state: "ok", detail: null }], { marked: false, built: false, prereqsOk: true })).toBe("done");
    expect(levelStatus(l2, [{ id: "x", label: "x", state: "missing", detail: null }], { marked: true, built: false, prereqsOk: true })).toBe("done");
    expect(levelStatus(LEVEL_BY_ID.L5, [], { marked: false, built: false, prereqsOk: true })).toBe("not_built");
    expect(levelStatus(LEVEL_BY_ID.L4, [], { marked: false, built: true, prereqsOk: true })).toBe("open");
    expect(levelStatus(LEVEL_BY_ID.L1, [], { marked: false, built: false, prereqsOk: false })).toBe("open");
  });
  it("locks a level until every level below it is done", () => {
    const order = [{ id: "L1" as const, label: "Foundation", done: true }, { id: "L2" as const, label: "General ledger", done: false }, { id: "L3" as const, label: "Tax", done: false }, { id: "L4" as const, label: "Sub-ledgers", done: false }];
    expect(lockReason(order, "L1")).toBeNull();
    expect(lockReason(order, "L2")).toBeNull();
    expect(lockReason(order, "L4")).toBe("Finish General ledger first");
    order[1].done = true;
    expect(lockReason(order, "L4")).toBe("Finish Tax first");
    order[2].done = true;
    expect(lockReason(order, "L4")).toBeNull();
  });
});

const user = (key: string, value: string): [string, Answer] => [key, { key, value, source: { kind: "user" } }];
const AR = MODULE_BY_ID.ar;
const ctxOf = (answers: [string, Answer][], steps: [string, StepRow][] = []): Context => ({ answers: new Map(answers), steps: new Map(steps), objects: new Map(), cutover: "2026-12-31" });

describe("push order", () => {
  const all = AR.questions.map((q) => user(q.key, q.options[q.options.length - 1] === "No" ? "No" : q.options[0]));
  it("waits for the questions, then lists Load items in the module's order, grouped A to D", () => {
    const open = pushItems(AR, ctxOf([]), () => false);
    expect(open.every((i) => i.state === "waits")).toBe(true);
    expect(open[0].why).toBeTruthy();
    const items = pushItems(AR, ctxOf(all), () => false);
    const groups = items.map((i) => i.group);
    expect(groups).toEqual([...groups].sort());
    expect(items.find((i) => i.step === "cust")?.how).toBe("run");
    expect(items.find((i) => i.step === "mop")?.how).toBe("download");
    expect(pushItems(AR, ctxOf(all), () => true).find((i) => i.step === "mop")?.how).toBe("package");
  });
  it("Push next is the first item that is not done", () => {
    const items = pushItems(AR, ctxOf(all), () => false);
    const first = nextPush(items);
    expect(first?.step).toBe(items[0].step);
    const done = items.map((i, k) => (k === 0 ? { ...i, state: "done" as const } : i));
    expect(nextPush(done)?.step).toBe(items[1].step);
    expect(nextPush(done.map((i) => ({ ...i, state: "done" as const })))).toBeNull();
  });
  it("an entity step the cockpit sent is done, a refused one failed with its message", () => {
    const row = (state: "done" | "failed"): StepRow => ({ ...blankStep("mop"), extra: { push: { ticket: "t", company: "PCBC", at: "2026-12-20", state, message: state === "failed" ? "Refused" : "" } } });
    expect(pushItems(AR, ctxOf(all, [["mop", row("done")]]), () => true).find((i) => i.step === "mop")?.state).toBe("done");
    const failed = pushItems(AR, ctxOf(all, [["mop", row("failed")]]), () => true).find((i) => i.step === "mop");
    expect([failed?.state, failed?.why]).toEqual(["failed", "Refused"]);
  });
  it("locks the button for one reason, in the order a person would fix them", () => {
    const base = { prereq: null, level: null, questions: 0, connected: true, busy: false };
    expect(pushLock(base)).toBeNull();
    expect(pushLock({ ...base, connected: false, questions: 3 })).toBe("Connect the new system first");
    expect(pushLock({ ...base, questions: 1, level: "Finish Tax first" })).toBe("1 question to answer first");
    expect(pushLock({ ...base, prereq: "Missing in D365: company exists", level: "Finish Tax first" })).toContain("Missing in D365");
    expect(pushLock({ ...base, level: "Finish Tax first" })).toBe("Finish Tax first");
    expect(pushLock({ ...base, busy: true })).toBe("A push is still running");
  });
});

describe("what D365 already has", () => {
  const file = [{ No: "C1", Name: "One", Group: "DOM" }, { No: "C2", Name: "Two", Group: "DOM" }, { No: "C3", Name: "Three", Group: "OVS" }, { No: "", Name: "No key", Group: "" }];
  const there = [{ No: "c1", Name: "One", Group: "DOM" }, { No: "C2", Name: "Twos", Group: "DOM" }];
  it("tells new, already there and differs, with the fields that differ", () => {
    const rows = compareRecords(file, there, ["No"], ["Name", "Group"]);
    expect(rows.map((r) => r.state)).toEqual(["already", "differs", "new", "new"]);
    expect(rows[1].differs).toEqual(["Name"]);
    expect(summarise(rows)).toEqual({ in_file: 4, already: 1, new: 2, differs: 1 });
  });
  it("compares numbers as numbers and ignores a field the file leaves empty", () => {
    const rows = compareRecords([{ K: "A", Limit: "10", Name: "" }], [{ K: "A", Limit: "10.00", Name: "Kept" }], ["K"], ["Limit", "Name"]);
    expect(rows[0].state).toBe("already");
  });
  it("sends new records, and differing ones only when asked", () => {
    const rows = compareRecords(file, there, ["No"], ["Name"]);
    expect(toSend(file, rows, false).map((r) => r.No)).toEqual(["C3", ""]);
    expect(toSend(file, rows, true).map((r) => r.No)).toEqual(["C2", "C3", ""]);
  });
});
