import { describe, expect, it } from "vitest";
import { OnlineError, type ModelField } from "../contract";
import { buildPicture, cardsOf, type CardsInput } from "./cards";
import { writesOf, type Row } from "./compare";
import { MODULES, MODULE_BY_ID } from "./defs";
import { fieldsOf } from "./entity";
import { howOf } from "./how";
import { emptyEvidence, type ItemEvidence } from "./plan";
import { keptRefusal, mayExplain, plainError } from "./refusals";
import type { Answer, StepDef } from "./types";

// Made-up companies and people only: SRC copied to NEW1 inside one D365.
const defs = MODULES.filter((m) => m.available);
const HR = MODULE_BY_ID.hr;
const step = (id: string): StepDef => HR.steps.find((s) => s.id === id)!;
const entity = (id: string) => step(id) as Extract<StepDef, { kind: "entity" }>;
const SRC = { code: "SRC", name: "Source company" };
const NEW1 = { code: "NEW1", name: "New one" };
const ev = (over: Partial<ItemEvidence> = {}): ItemEvidence => ({ ...emptyEvidence(), listFound: true, ...over });
const emp = (n: string, co: string, start = "2020-01-01"): Row => ({ PersonnelNumber: n, LegalEntityId: co, EmploymentStartDate: start, EmploymentEndDate: "", WorkerType: "Employee" });

function fixture(over: Partial<Record<string, ItemEvidence>> = {}): CardsInput {
  const evidence: Record<string, ItemEvidence> = {};
  for (const m of defs) for (const s of m.steps) {
    if (s.kind === "questions") continue;
    const id = `${m.id}:${s.id}`;
    const rows = m.id === "hr" && s.kind === "entity" ? [{ Name: "X" }] : [];
    evidence[id] = over[id] ?? (s.kind === "entity" ? ev({ source: rows, sourceCount: rows.length, there: { NEW1: [] } }) : ev({ source: [], sourceCount: 0 }));
  }
  return { defs, start: "copy", source: SRC, targets: [NEW1], sameSystem: true, setup: { sqlReady: true, connected: true, sourceConnected: true, read: true, daySet: true }, evidence, answers: [], decisions: [] };
}
const answer = (key: string, value: string): Answer & { module: "hr" } => ({ module: "hr", key, value, source: { kind: "user" } });
const COPY = [answer("scope", "Copy"), answer("people", "Yes, copy the employments")];
const viewOf = (input: CardsInput, id: string) => buildPicture(input).items.find((i) => i.id === `hr:${id}` && i.company === "NEW1")!;

/** The source employs W1 and W2; the new company already employs W9, and every worker is shared. */
const people = (): CardsInput => ({
  ...fixture({
    "hr:wrk": ev({ source: [{ PersonnelNumber: "W1" }, { PersonnelNumber: "W2" }], sourceCount: 2, there: { NEW1: [{ PersonnelNumber: "W1" }, { PersonnelNumber: "W2" }, { PersonnelNumber: "W9" }] } }),
    "hr:emp": ev({ source: [emp("W1", "SRC"), emp("W2", "SRC")], sourceCount: 2, there: { NEW1: [emp("W9", "NEW1")] } }),
  }),
  answers: COPY,
});

describe("the questions of the human resources floor", () => {
  it("has three questions, all asked", () => {
    expect(HR.questions.map((q) => q.key)).toEqual(["scope", "people", "positions"]);
    expect(cardsOf(fixture()).map((c) => c.id).filter((id) => id.startsWith("decide:hr:"))).toEqual(["decide:hr:scope"]);
    const ids = cardsOf({ ...fixture(), answers: [answer("scope", "Copy")] }).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["decide:hr:people", "decide:hr:positions"]));
  });

  it("switches the employments and assignments off for Set-up only, and the set-up off for Leave out", () => {
    const off = (answers: ReturnType<typeof answer>[], id: string) => viewOf({ ...fixture(), answers }, id).state === "off";
    expect(off([answer("scope", "Copy"), answer("people", "Set-up only")], "emp")).toBe(true);
    expect(off([answer("scope", "Copy"), answer("people", "Set-up only")], "asg")).toBe(true);
    expect(off(COPY, "emp")).toBe(false);
    for (const id of ["dept", "job", "pos", "wrk", "par", "emp", "asg"]) expect(off([answer("scope", "Leave out")], id), id).toBe(true);
  });

  it("offers no card that ends anything in the source company", () => {
    const text = JSON.stringify(HR.questions);
    expect(text).not.toMatch(/\b(end|terminate|transfer)\b/i);
  });
});

describe("what is written", () => {
  it("never writes workers, departments, jobs or positions", () => {
    const facts = { listFound: true, planned: 3, writable: null };
    for (const id of ["wrk", "dept", "job", "pos", "phier", "asg"]) expect(howOf(step(id), facts), id).toBe("checked");
    expect(howOf(step("emp"), facts)).toBe("odata");
  });

  it("plans one employment per source employment in the new company, and leaves one the new company already has", () => {
    const v = viewOf(people(), "emp");
    expect(v.plan!.rows.map((r) => `${r.PersonnelNumber}@${r.LegalEntityId}`)).toEqual(["W1@NEW1", "W2@NEW1"]);
    expect(v.plan!.problems).toEqual([]);
    expect(v.compared!.counts).toMatchObject({ new: 2, extra: 1 });
    expect(writesOf(v.compared!).insert.map((r) => r.PersonnelNumber)).toEqual(["W1", "W2"]);
  });

  it("finds an employment whose worker D365 does not have", () => {
    const input = people();
    const hire = { ...input, evidence: { ...input.evidence, "hr:emp": ev({ source: [emp("W1", "SRC"), emp("W7", "SRC")], sourceCount: 2, there: { NEW1: [] } }) } };
    expect(viewOf(hire, "emp").plan!.problems.filter((p) => p.kind === "ref").map((p) => p.value)).toEqual(["W7"]);
  });

  it("never plans a record for the source company", () => {
    const picture = buildPicture(people());
    for (const v of picture.items.filter((i) => i.module === "hr" && i.plan)) {
      for (const r of v.plan!.rows) {
        expect(r.LegalEntityId ?? "NEW1", v.id).not.toBe("SRC");
        expect(r.dataAreaId ?? "NEW1", v.id).not.toBe("SRC");
      }
    }
  });
});

describe("personal data", () => {
  const wide = (names: string[], keys: string[] = []): ModelField[] =>
    [...names, "BirthDate", "PersonalIdentificationNumber", "PrimaryAddress", "BankAccountNumber", "AnnualSalary"].map((name) => ({ name, label: name, type: "String", required: false, key: keys.includes(name) }));

  it("reads and keeps only the fields of the definition, never the full list D365 offers", () => {
    for (const id of ["wrk", "emp", "asg"]) {
      const s = entity(id);
      expect(s.entity.personal, id).toBe(true);
      const own = s.entity.fields.map((f) => f.name);
      expect(fieldsOf(s, wide(own)).map((f) => f.name), id).toEqual(own);
    }
    expect(fieldsOf(entity("emp"), null).map((f) => f.name)).toEqual(["PersonnelNumber", "LegalEntityId", "EmploymentStartDate", "EmploymentEndDate", "WorkerType"]);
    expect(fieldsOf(entity("wrk"), wide(["PersonnelNumber", "Name"])).map((f) => f.name)).toEqual(["PersonnelNumber", "Name"]);
  });

  it("takes the keys D365 names for the definition's fields", () => {
    const asg = fieldsOf(entity("asg"), wide(["PositionId", "PersonnelNumber", "ValidFrom", "ValidTo"], ["PositionId", "ValidFrom"]));
    expect(asg.filter((f) => f.key).map((f) => f.name)).toEqual(["PositionId", "ValidFrom"]);
  });

  it("keeps the key and the kind of a refused record, never D365's words", () => {
    const r = { key: "W1|NEW1|2020-01-01", status: 400, message: "Worker Jane Example (born 1980-01-01) does not exist" };
    const kept = keptRefusal(entity("emp"), r);
    expect(kept).toEqual({ key: "W1|NEW1|2020-01-01", status: 400, message: "D365 refused the record (missing_ref)", kind: "missing_ref" });
    expect(JSON.stringify(kept)).not.toContain("Jane");
    const other = MODULE_BY_ID.ar.steps.find((s) => s.kind === "entity") as Extract<StepDef, { kind: "entity" }>;
    expect(keptRefusal(other, r).message).toContain("Jane");
  });

  it("never asks the AI about a refusal, and keeps no D365 words in an error", () => {
    expect(mayExplain(entity("emp"))).toBe(false);
    expect(mayExplain(entity("wrk"))).toBe(false);
    expect(mayExplain(entity("par"))).toBe(true);
    const e = plainError(entity("emp"), new OnlineError("Jane Example: national id 123 is invalid", 400)) as OnlineError;
    expect(e).toBeInstanceOf(OnlineError);
    expect(e.message).toBe("D365 answered 400");
    expect(e.status).toBe(400);
    const kept = new OnlineError("keep me", 500, true);
    expect(plainError(entity("par"), kept)).toBe(kept);
  });
});
