import { describe, expect, it } from "vitest";
import { buildPicture, cardsOf, effectsOf, resolveEffects, type CardsInput } from "./cards";
import { MODULES } from "./defs";
import { emptyEvidence, type ItemEvidence } from "./plan";
import { questionsPrint } from "./ai";
import type { Row } from "./compare";

const defs = MODULES.filter((m) => m.available);
const SRC = { code: "SRC", name: "Source company" };
const NEW1 = { code: "NEW1", name: "New one" };
const NEW2 = { code: "NEW2", name: "New two" };

const rows = (n: number, make: (i: number) => Row): Row[] => Array.from({ length: n }, (_, i) => make(i));
const ev = (over: Partial<ItemEvidence>): ItemEvidence => ({ ...emptyEvidence(), listFound: true, ...over });

/** The split: the source has data for most lists; NEW1 has a complete set-up, NEW2 an incomplete ledger. */
function fixture(): CardsInput {
  const evidence: Record<string, ItemEvidence> = {};
  for (const m of defs) for (const s of m.steps) {
    const id = `${m.id}:${s.id}`;
    if (s.kind === "object") evidence[id] = ev({ source: [], sourceCount: 0 });
    else if (s.kind === "entity") evidence[id] = ev({ source: [], there: { NEW1: [], NEW2: [] } });
  }
  evidence["ar:cust"] = ev({ source: rows(6, (i) => ({ Account: `C${i}`, Division: i < 3 ? "NEW1" : "NEW2", Group: "G" })), sourceCount: 6 });
  evidence["ar:terms"] = ev({ source: rows(4, (i) => ({ Code: `T${i}` })), sourceCount: 4 });
  evidence["gl:cur"] = ev({ source: rows(2, (i) => ({ CurrencyCode: ["AED", "USD"][i] })), there: { NEW1: [], NEW2: [] } });
  const jn = (n: number, p = "J"): Row[] => rows(n, (i) => ({ Name: `${p}${i}`, VoucherSeriesCode: `SRC-${i}` }));
  const seq = (p: string): Row[] => rows(14, (i) => ({ NumberSequenceCode: `${p}-${i}` }));
  evidence["gl:seq"] = ev({ source: seq("SRC"), there: { NEW1: seq("NEW1"), NEW2: seq("NEW2") } });
  evidence["gl:jn"] = ev({ source: jn(14), there: { NEW1: jn(25), NEW2: [] } });
  evidence["ar:pp"] = ev({
    source: rows(3, (i) => ({ PostingProfile: `P${i}`, SummaryMainAccountIdDisplayValue: i < 2 ? "1100" : "1200" })), there: { NEW1: rows(2, (i) => ({ PostingProfile: `P${i}`, SummaryMainAccountIdDisplayValue: "1100" })), NEW2: [] },
  });
  evidence["gl:led"] = ev({
    source: [{ LegalEntityId: "SRC", FiscalCalendar: "CAL", AccountingCurrency: "AED", ChartOfAccounts: "COA" }],
    there: { NEW1: [{ LegalEntityId: "NEW1", FiscalCalendar: "CAL", AccountingCurrency: "AED", ChartOfAccounts: "COA" }], NEW2: [{ LegalEntityId: "NEW2", FiscalCalendar: "", AccountingCurrency: "AED", ChartOfAccounts: "COA" }] },
  });
  return {
    defs, start: "copy", source: SRC, targets: [NEW1, NEW2], sameSystem: true,
    setup: { sqlReady: true, connected: true, sourceConnected: true, read: true, daySet: true },
    evidence, answers: [], decisions: [],
  };
}

describe("cardsOf", () => {
  it("asks setup questions before anything else and nothing after", () => {
    const f = fixture();
    const c = cardsOf({ ...f, setup: { ...f.setup, connected: false } });
    expect(c).toHaveLength(1);
    expect(c[0].rule).toBe("setup");
    expect(cardsOf({ ...f, setup: { ...f.setup, read: false } })[0].id).toBe("setup:build:read");
  });

  it("gives the split its cards and no card for lists with no rows", () => {
    const ids = cardsOf(fixture()).map((c) => c.id);
    expect(ids).toContain("same:build:all");
    expect(ids).toContain("decide:gl:history");
    expect(ids).toContain("decide:gl:interco");
    expect(ids).toContain("decide:ar:openonly");
    expect(ids.some((i) => i.startsWith("split:ar:cust"))).toBe(true);
    expect(ids.filter((i) => i.startsWith("gap:"))).toEqual([]);
    expect(ids.some((i) => i.startsWith("fix:"))).toBe(false);
  });

  it("asks exactly the cards of the split", () => {
    const ids = cardsOf(fixture()).map((c) => c.id).filter((i) => !i.startsWith("same:") || i === "same:build:all");
    expect(ids.sort()).toEqual(["decide:ar:openonly", "decide:ar:pp", "decide:gl:history", "decide:gl:interco", "decide:fa:assets", "decide:fa:scope", "decide:gl:ledger:NEW2", "decide:hr:people", "decide:hr:positions", "decide:hr:scope", "decide:inv:codes", "decide:inv:scope", "decide:pma:opening", "decide:pma:posting", "decide:pma:revrec", "same:build:all", "split:ar:cust"].sort());
  });
  it("never writes the 11 journal names only the target has", () => {
    const v = buildPicture(fixture()).items.find((i) => i.id === "gl:jn" && i.company === "NEW1")!;
    expect(v.compared?.counts.extra).toBe(11);
    expect(v.compared?.rows.some((r) => r.state === "new")).toBe(false);
  });
  it("is a pure function of its input", () => {
    const f = fixture();
    expect(cardsOf(f)).toEqual(cardsOf(f));
  });

  it("replays a decision and undo is dropping it", () => {
    const f = fixture();
    const card = cardsOf(f).find((c) => c.id === "decide:gl:history")!;
    const effects = resolveEffects(card, card.options[0].id)!;
    const d = { card: card.id, option: card.options[0].id, detail: { effects }, at: "2026-12-21T10:00:00Z" };
    const after = cardsOf({ ...f, decisions: [d] }).map((c) => c.id);
    expect(after).not.toContain("decide:gl:history");
    expect(effectsOf([d])).toEqual(effects);
    expect(cardsOf({ ...f, decisions: [] }).map((c) => c.id)).toContain("decide:gl:history");
  });

  it("puts ask-me-later cards behind the others and keeps refusals first", () => {
    const f = fixture();
    const first = cardsOf(f).find((c) => c.later && c.id !== "same:build:all")!;
    const later = { card: first.id, option: null, detail: {}, at: "2026-12-21T10:00:00Z", later_at: "2026-12-21T10:00:00Z" };
    const ordered = cardsOf({ ...f, decisions: [later] });
    const at = ordered.findIndex((c) => c.id === first.id);
    expect(at).toBeGreaterThan(ordered.findIndex((c) => c.id === "same:build:all"));
    expect(at).toBe(ordered.length - 1 - ordered.slice(at + 1).length);
  });

  it("builds a picture with an item per target company", () => {
    const p = buildPicture(fixture());
    expect(p.items.filter((i) => i.id === "gl:cur").map((i) => i.company).sort()).toEqual(["NEW1", "NEW2"]);
  });
});

describe("a requirements document read against older questions", () => {
  const doc = (questions: string | null = null) => ({ id: "f1", name: "frd.pdf", questions });
  const now = questionsPrint(MODULES);
  const withDocs = (documents: CardsInput["documents"], decisions: CardsInput["decisions"] = []): CardsInput => ({ ...fixture(), documents, questionsNow: now, decisions });
  const rereads = (i: CardsInput) => cardsOf(i).filter((c) => c.rule === "reread");

  it("asks first to read it again", () => {
    const card = cardsOf(withDocs([doc("00000000")]))[0];
    expect(card).toMatchObject({ rule: "reread", title: "The requirements document was read before these questions", blocks: false });
    expect(card.options.map((o) => o.label)).toEqual(["Read it again", "Not now"]);
    expect(card.options[0].effects).toEqual([{ do: "reread", file: "f1" }]);
  });

  it("says nothing when it was read against these questions, was put away, or cannot be read here", () => {
    expect(rereads(withDocs([doc(now)]))).toEqual([]);
    expect(rereads(withDocs(undefined))).toEqual([]);
    const card = rereads(withDocs([doc()]))[0];
    expect(rereads(withDocs([doc()], [{ card: card.id, option: "later", detail: null, at: "2026-12-26T00:00:00Z" }]))).toEqual([]);
  });

  it("changes its mark when a question or an option does", () => {
    const [first, ...rest] = defs;
    const changed = [{ ...first, questions: first.questions.map((q, i) => (i === 0 ? { ...q, options: [...q.options, "Another"] } : q)) }, ...rest];
    expect(questionsPrint(defs)).toBe(questionsPrint([...defs].reverse()));
    expect(questionsPrint(changed)).not.toBe(questionsPrint(defs));
  });
});

describe("a list D365 did not give", () => {
  const line = "D365 did not give this list: No right to read this list";

  it("is shown as not read, never as one the source has nothing in, and offers nothing that writes", () => {
    const f = fixture();
    f.evidence = { ...f.evidence, "ar:mop": ev({ source: null, sourceCount: 0, listFound: false, listMessage: line }) };
    const p = buildPicture(f);
    const item = p.items.find((i) => i.id === "ar:mop" && i.company === "NEW1")!;
    expect(item).toMatchObject({ unread: true, note: line, state: "hand", records: 0 });
    expect(p.cards.flatMap((c) => c.options.flatMap((o) => o.effects)).filter((e) => "items" in e && e.items.includes("ar:mop"))).toEqual([]);
  });
});

describe("the finished-projects card", () => {
  const withProjects = (projects: Row[], balances: Row[] = []): CardsInput => {
    const f = fixture();
    return { ...f, evidence: { ...f.evidence, "pma:prj": ev({ source: projects, there: { NEW1: [], NEW2: [] } }), "pma:open": ev({ file: balances }) } };
  };
  const projects = [{ ProjectID: "P1", ProjectName: "One", ProjectStage: "Finished" }, { ProjectID: "P2", ProjectName: "Two", ProjectStage: "Finished" }, { ProjectID: "P3", ProjectName: "Three", ProjectStage: "In process" }];
  const card = (i: CardsInput) => cardsOf(i).find((c) => c.rule === "finished");

  it("counts only finished projects without a balance", () => {
    expect(card(withProjects(projects))).toMatchObject({ title: "2 finished projects. Leave them out?", records: 2 });
    expect(card(withProjects(projects, [{ ProjectID: "P1" }]))).toMatchObject({ title: "1 finished project. Leave it out?", records: 1 });
    expect(card(withProjects(projects.slice(2)))).toBeUndefined();
  });
  it("has three answers: leave out, bring all, and all but some", () => {
    const c = card(withProjects(projects))!;
    expect(c.options.map((o) => o.label)).toEqual(["Leave out", "Bring all"]);
    expect(resolveEffects(c, "yes")).toEqual([{ do: "leaveOut", item: "pma:prj", values: ["Finished"] }]);
    expect(resolveEffects(c, "bring")).toEqual([{ do: "later" }]);
    const but = resolveEffects(c, "yes", { except: ["P2"] })!;
    expect(but).toEqual([{ do: "leaveOut", item: "pma:prj", values: ["Finished"], keep: ["P2"] }]);
    expect(effectsOf([{ card: c.id, option: "yes", detail: { effects: but, except: ["P2"] }, at: "2026-12-26T00:00:00Z" }])).toEqual(but);
    const after = buildPicture({ ...withProjects(projects), decisions: [{ card: c.id, option: "yes", detail: { effects: but, except: ["P2"] }, at: "2026-12-26T00:00:00Z" }] });
    expect(after.cards.some((x) => x.rule === "finished")).toBe(false);
    expect(after.items.find((i) => i.id === "pma:prj" && i.company === "NEW1")).toMatchObject({ left_out: 1, records: 2 });
  });
  it("asks which stage means finished when no stage says so plainly", () => {
    const c = card(withProjects([{ ProjectID: "P1", ProjectStage: "Closing out" }, { ProjectID: "P2", ProjectStage: "Running" }]))!;
    expect(c.title).toBe("Which projects are finished?");
    expect(c.options.map((o) => o.label)).toEqual(['Leave out "Closing out"', 'Leave out "Running"', "Bring all"]);
    expect(c.recommended).toBe(false);
  });
});
