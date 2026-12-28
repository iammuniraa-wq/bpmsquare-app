import { describe, expect, it } from "vitest";
import { READ_SCHEMA, readPrompt } from "./ai";
import { buildPicture, cardsOf, type CardsInput } from "./cards";
import type { Effect } from "./cardTypes";
import type { Row } from "./compare";
import { MODULES, MODULE_BY_ID } from "./defs";
import { prefillRows } from "./engine";
import { floorOf } from "./floors";
import { howOf } from "./how";
import { loadPlan, type LoadItem } from "./loadPlan";
import { emptyEvidence, type ItemEvidence } from "./plan";
import { MODULE_IDS, type Answer, type StepDef } from "./types";

// Made-up companies only: SRC copied to NEW1 and NEW2.
const defs = MODULES.filter((m) => m.available);
const PMA = MODULE_BY_ID.pma;
const step = (id: string): StepDef => PMA.steps.find((s) => s.id === id)!;
const entity = (id: string) => step(id) as Extract<StepDef, { kind: "entity" }>;
const SRC = { code: "SRC", name: "Source company" };
const NEW1 = { code: "NEW1", name: "New one" };
const NEW2 = { code: "NEW2", name: "New two" };
const ev = (over: Partial<ItemEvidence> = {}): ItemEvidence => ({ ...emptyEvidence(), listFound: true, ...over });

/** A source that holds one record in every list of the projects floor, unless told otherwise. */
function fixture(source: Partial<Record<string, Row[]>> = {}): CardsInput {
  const evidence: Record<string, ItemEvidence> = {};
  for (const m of defs) for (const s of m.steps) {
    if (s.kind === "questions") continue;
    const id = `${m.id}:${s.id}`;
    const rows = source[id] ?? (m.id === "pma" && s.kind === "entity" ? [{ Name: "X" }] : []);
    evidence[id] = s.kind === "entity" ? ev({ source: rows, sourceCount: rows.length, there: { NEW1: [], NEW2: [] } }) : ev({ source: [], sourceCount: 0 });
  }
  return { defs, start: "copy", source: SRC, targets: [NEW1, NEW2], sameSystem: true, setup: { sqlReady: true, connected: true, sourceConnected: true, read: true, daySet: true }, evidence, answers: [], decisions: [] };
}
const answer = (key: string, value: string): Answer & { module: "pma" } => ({ module: "pma", key, value, source: { kind: "user" } });
const stateOf = (input: CardsInput, id: string) => buildPicture(input).items.find((i) => i.id === `pma:${id}` && i.company === "NEW1")!;

describe("the questions of the projects floor", () => {
  it("has ten questions", () => {
    expect(PMA.questions).toHaveLength(10);
  });

  it("switches each item off for the answers that switch it off, and only for those", () => {
    for (const s of PMA.steps) {
      if (!s.on) continue;
      const q = PMA.questions.find((x) => x.key === s.on)!;
      const off = q.offWhen ?? ["No"];
      for (const value of q.options) {
        if (s.kind === "manual" || s.kind === "reconcile") continue;
        const input = { ...fixture(), answers: [answer(q.key, value)] };
        const item = stateOf(input, s.id);
        expect(item.state === "off", `${s.id} with ${q.key} = ${value}`).toBe(off.includes(value));
      }
    }
  });

  it("asks the levels of the work breakdown structure only when there is one, and fills the template to match", () => {
    const ids = (wbs: string) => cardsOf({ ...fixture(), answers: [answer("wbs", wbs)] }).map((c) => c.id);
    expect(ids("Yes")).toContain("decide:pma:wbsshape");
    expect(ids("No")).not.toContain("decide:pma:wbsshape");
    const rows = (shape: string) => prefillRows(entity("wbst"), { answers: new Map([["wbsshape", answer("wbsshape", shape)]]) });
    const [three, five] = PMA.questions.find((q) => q.key === "wbsshape")!.options;
    expect(rows(three).map((r) => r.Level)).toEqual(["1", "1", "1"]);
    expect(rows(five).map((r) => r.Level)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("takes its answers from the source company", () => {
    const rec = (input: CardsInput, key: string) => cardsOf(input).find((c) => c.id === `decide:pma:${key}`)?.options[0].label;
    expect(rec(fixture(), "revrec")).toBe("By percentage of completion");
    expect(rec(fixture({ "pma:ctpl": [] }), "revrec")).toBe("When the contract is complete");
    const none = fixture({ "pma:hcost": [] });
    expect(cardsOf(none).map((c) => c.id)).not.toContain("decide:pma:hours");
    expect(stateOf(none, "hsales").state).toBe("off");
  });
});

describe("the load order and how each item is written", () => {
  const order = (): string[] => {
    const items: LoadItem[] = [];
    for (const m of defs) m.steps.forEach((s, n) => {
      if (s.kind === "questions" || s.kind === "manual") return;
      items.push({ id: `${m.id}:${s.id}`, floor: s.floor ?? floorOf(s, m.id), state: "ready", how: "odata", order: n, after: [...(s.after ?? [])], reconcile: s.kind === "reconcile" });
    });
    return loadPlan(items).map((i) => i.id);
  };

  it("puts every project item after the ledger and receivables, in the order D365 needs", () => {
    const all = order();
    const at = (id: string) => all.indexOf(`pma:${id}`);
    expect(at("grp")).toBeLessThan(at("post"));
    expect(at("catg")).toBeLessThan(at("cat"));
    expect(at("scat")).toBeLessThan(at("cat"));
    for (const [a, b] of [["con", "fund"], ["fund", "prj"], ["prj", "wbs"], ["prj", "hcost"], ["wbs", "frule"]]) expect(at(a), `${a} before ${b}`).toBeLessThan(at(b));
    const first = all.findIndex((i) => i.startsWith("pma:"));
    expect(all.slice(0, first).some((i) => i === "ar:rec")).toBe(true);
    // Only the approvals floor stands above the projects floor (it is read, never written).
    const rest = all.slice(first);
    expect(rest.every((i) => i.startsWith("pma:") || i.startsWith("wf:"))).toBe(true);
    expect(rest.filter((i) => i.startsWith("pma:")).pop()).toBe("pma:prec");
    expect(rest.findIndex((i) => i.startsWith("wf:"))).toBeGreaterThan(rest.indexOf("pma:prec"));
  });

  it("checks workers, keeps the opening journal by hand, and keeps an item whose list is unknown by hand", () => {
    const facts = { listFound: true, planned: 3, writable: null };
    expect(howOf(step("wrk"), facts)).toBe("checked");
    expect(howOf(step("emp"), facts)).toBe("checked");
    expect(howOf(step("open"), facts)).toBe("hand");
    expect(howOf(step("grp"), { ...facts, listFound: false })).toBe("hand");
    expect(howOf(step("grp"), facts)).toBe("odata");
  });
});

describe("contracts divided between two companies", () => {
  const source: Partial<Record<string, Row[]>> = {
    "pma:con": [{ ProjectContractID: "C1", Region: "NEW1", SalesCurrency: "AED" }, { ProjectContractID: "C2", Region: "NEW2", SalesCurrency: "AED" }],
    "pma:fund": [{ ProjectContractID: "C1", FundingSourceId: "F1" }, { ProjectContractID: "C2", FundingSourceId: "F2" }],
    "pma:prj": [{ ProjectID: "P1", ProjectContractID: "C1" }, { ProjectID: "P2", ProjectContractID: "C2" }],
    "pma:wbs": [{ ProjectId: "P1", TaskId: "T1" }, { ProjectId: "P2", TaskId: "T2" }],
    "pma:frule": [{ ProjectContractId: "C1", FundingSourceId: "F1", Priority: "1" }, { ProjectContractId: "C2", FundingSourceId: "F2", Priority: "1" }],
    "pma:miles": [{ ProjectContractId: "C1", ContractLineMilestoneIdentifier: "M1" }, { ProjectContractId: "C2", ContractLineMilestoneIdentifier: "M2" }],
    "pma:hcost": [{ ProjectId: "P2", CategoryId: "H", CostPrice: "1" }, { ProjectId: "", CategoryId: "H", CostPrice: "2" }],
  };
  const assign: Effect = { do: "assign", item: "pma:con", by: { field: "Region", map: { NEW1: ["NEW1"], NEW2: ["NEW2"] } } };
  const input = (): CardsInput => ({ ...fixture(source), decisions: [{ card: "split:pma:con", option: "f:Region", detail: { effects: [assign] }, at: "2026-12-26T00:00:00Z" }] });

  it("takes funding, projects, their work breakdown, funding rules and milestones with the contract", () => {
    const view = buildPicture(input());
    const keys = (id: string, company: string, field: string) => view.items.find((i) => i.id === `pma:${id}` && i.company === company)!.plan!.rows.map((r) => r[field]);
    expect(keys("con", "NEW1", "ProjectContractID")).toEqual(["C1"]);
    expect(keys("fund", "NEW1", "FundingSourceId")).toEqual(["F1"]);
    expect(keys("prj", "NEW1", "ProjectID")).toEqual(["P1"]);
    expect(keys("wbs", "NEW1", "TaskId")).toEqual(["T1"]);
    expect(keys("frule", "NEW1", "FundingSourceId")).toEqual(["F1"]);
    expect(keys("miles", "NEW1", "ContractLineMilestoneIdentifier")).toEqual(["M1"]);
    expect(keys("wbs", "NEW2", "TaskId")).toEqual(["T2"]);
  });

  it("sends a price that names no project to every company", () => {
    const view = buildPicture(input());
    const prices = (company: string) => view.items.find((i) => i.id === "pma:hcost" && i.company === company)!.plan!.rows.map((r) => r.CostPrice);
    expect(prices("NEW1")).toEqual(["2"]);
    expect(prices("NEW2")).toEqual(["1", "2"]);
  });

  it("asks the division once, on the contracts", () => {
    const splits = cardsOf(fixture(source)).filter((c) => c.id.startsWith("split:pma:")).map((c) => c.id);
    expect(splits).toEqual(["split:pma:con"]);
  });
});

describe("reading a requirements document", () => {
  it("names the projects module as a document of its own, with its ten questions", () => {
    const prompt = readPrompt(MODULES, "frd.pdf", null);
    expect(prompt).toContain("Module pma: Project management and accounting. It may be a document of its own.");
    for (const q of PMA.questions) expect(prompt).toContain(`- module "pma", key "${q.key}"`);
    const schema = READ_SCHEMA as { properties: { sections: { items: { properties: { module: { enum: string[] } } } } } };
    expect(schema.properties.sections.items.properties.module.enum).toEqual([...MODULE_IDS, "none"]);
  });
});

describe("project parameters", () => {
  it("are loaded as one record per company, after what they point to, and no longer a by-hand tick", () => {
    const par = entity("par");
    expect(par.kind).toBe("entity");
    expect(par.entity.name).toBe("ProjectParameterEntity");
    expect(par.entity.shape).toBe("one");
    expect(par.after).toEqual(expect.arrayContaining(["pma:cat", "pma:jn", "pma:cal", "pma:fmodel", "pma:akey"]));
    const hand = step("hand") as Extract<StepDef, { kind: "manual" }>;
    expect(JSON.stringify(hand)).not.toContain("\"par\"");
  });
});

describe("a one-record list on the floor", () => {
  it("counts its record, so the floor line is never blank", () => {
    const input = fixture({ "pma:par": [{ DefaultCategoryHour: "X" }] });
    const par = buildPicture(input).items.find((i) => i.id === "pma:par" && i.company === "NEW1")!;
    expect(par.counts.new + par.counts.same + par.counts.differs).toBe(1);
  });
});
