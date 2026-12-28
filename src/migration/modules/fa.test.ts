import { describe, expect, it } from "vitest";
import { buildPicture, cardsOf, type CardsInput } from "./cards";
import { writesOf, type Row } from "./compare";
import { MODULES, MODULE_BY_ID } from "./defs";
import { floorOf } from "./floors";
import { howOf } from "./how";
import { loadPlan, type LoadItem } from "./loadPlan";
import { emptyEvidence, type ItemEvidence } from "./plan";
import type { Answer, StepDef } from "./types";

// Made-up companies only: SRC copied to NEW1 inside one D365.
const defs = MODULES.filter((m) => m.available);
const FA = MODULE_BY_ID.fa;
const step = (id: string): StepDef => FA.steps.find((s) => s.id === id)!;
const SRC = { code: "SRC", name: "Source company" };
const NEW1 = { code: "NEW1", name: "New one" };
const ev = (over: Partial<ItemEvidence> = {}): ItemEvidence => ({ ...emptyEvidence(), listFound: true, ...over });
const model = (...keys: string[]) => keys.map((name) => ({ name, label: name, type: "String", required: true, key: true }));

/** A source that holds one record in every list of the fixed asset floor, unless told otherwise. */
function fixture(source: Partial<Record<string, Row[]>> = {}, over: Partial<Record<string, ItemEvidence>> = {}): CardsInput {
  const evidence: Record<string, ItemEvidence> = {};
  for (const m of defs) for (const s of m.steps) {
    if (s.kind === "questions") continue;
    const id = `${m.id}:${s.id}`;
    const rows = source[id] ?? (m.id === "fa" && s.kind === "entity" ? [{ Name: "X" }] : []);
    evidence[id] = over[id] ?? (s.kind === "entity" ? ev({ source: rows, sourceCount: rows.length, there: { NEW1: [] } }) : ev({ source: [], sourceCount: 0 }));
  }
  return { defs, start: "copy", source: SRC, targets: [NEW1], sameSystem: true, setup: { sqlReady: true, connected: true, sourceConnected: true, read: true, daySet: true }, evidence, answers: [], decisions: [] };
}
const answer = (key: string, value: string): Answer & { module: "fa" } => ({ module: "fa", key, value, source: { kind: "user" } });
const COPY = [answer("scope", "Copy")];
const stateOf = (input: CardsInput, id: string) => buildPicture(input).items.find((i) => i.id === `fa:${id}` && i.company === "NEW1")!;

describe("the questions of the fixed asset floor", () => {
  it("has two questions: the assets are asked once the set-up is copied", () => {
    expect(FA.questions.map((q) => q.key)).toEqual(["scope", "assets"]);
    expect(cardsOf(fixture()).map((c) => c.id).filter((id) => id.startsWith("decide:fa:"))).toEqual(["decide:fa:scope"]);
    expect(cardsOf({ ...fixture(), answers: [answer("scope", "Copy")] }).map((c) => c.id)).toContain("decide:fa:assets");
  });

  it("recommends leaving the assets out even when the source has assets", () => {
    const card = cardsOf({ ...fixture({ "fa:asset": [{ FixedAssetNumber: "A1" }] }), answers: [answer("scope", "Copy")] }).find((c) => c.id === "decide:fa:assets")!;
    expect(card.options[0].label).toBe("Leave out");
  });

  it("switches each item off for the answers that switch it off, and only for those", () => {
    for (const s of FA.steps) {
      if (s.kind !== "entity") continue;
      const q = FA.questions.find((x) => x.key === s.on)!;
      for (const value of q.options) {
        const others = FA.questions.filter((x) => x.key !== q.key).map((x) => answer(x.key, x.key === "scope" ? "Copy" : "Bring them"));
        const item = stateOf({ ...fixture(), answers: [...others, answer(q.key, value)] }, s.id);
        expect(item.state === "off", `${s.id} with ${q.key} = ${value}`).toBe((q.offWhen ?? []).includes(value));
      }
    }
    for (const id of ["asset", "abook", "open"]) expect(step(id).on, id).toBe("assets");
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

  it("loads profiles, books, groups and posting in the order D365 needs", () => {
    const all = order();
    const at = (id: string) => all.indexOf(`fa:${id}`);
    for (const [a, b] of [["dep", "book"], ["book", "gbs"], ["grp", "gbs"], ["pp", "ppl"], ["ppl", "par"], ["grp", "asset"], ["asset", "abook"]]) expect(at(a), `${a} before ${b}`).toBeLessThan(at(b));
    expect(all.indexOf("gl:mach")).toBeLessThan(at("ppl"));
  });

  it("keeps the opening values by hand", () => {
    expect(howOf(step("open"), { listFound: true, planned: 3, writable: null })).toBe("hand");
    expect(howOf(step("grp"), { listFound: true, planned: 3, writable: null })).toBe("odata");
  });
});

describe("company values and accounts", () => {
  it("gives a group the new company's number sequence, and asks when the new company has none", () => {
    const seq = (there: string): ItemEvidence => ev({ source: [{ NumberSequenceCode: "FA_SRC" }], sourceCount: 1, there: { NEW1: [{ NumberSequenceCode: there }] } });
    const grp = [{ AssetGroup: "G1", NumberSequenceCode: "FA_SRC" }];
    const ok = stateOf({ ...fixture({ "fa:grp": grp }, { "gl:seq": seq("FA_NEW1") }), answers: COPY }, "grp");
    expect(ok.plan!.rows[0].NumberSequenceCode).toBe("FA_NEW1");
    expect(ok.plan!.problems.filter((p) => p.kind === "ref")).toEqual([]);
    const none = ev({ source: [], sourceCount: 0, there: { NEW1: [{ NumberSequenceCode: "OTHER" }] } });
    const lacking = stateOf({ ...fixture({ "fa:grp": grp }, { "gl:seq": none }), answers: COPY }, "grp");
    expect(lacking.plan!.problems.filter((p) => p.kind === "ref").map((p) => p.value)).toEqual(["FA_NEW1"]);
  });

  it("finds a posting line whose account is not in the new company's chart", () => {
    const mach = ev({ source: [{ ChartOfAccounts: "C", MainAccountId: "1000" }], sourceCount: 1, there: { NEW1: [{ ChartOfAccounts: "C", MainAccountId: "1000" }] } });
    const lines = [{ PostingProfile: "P", BookId: "", AssetGroup: "", TransactionType: "Acquisition", MainAccountId: "1000", OffsetMainAccountId: "9999" }];
    const ppl = stateOf({ ...fixture({ "fa:ppl": lines }, { "gl:mach": mach }), answers: COPY }, "ppl");
    const refs = ppl.plan!.problems.filter((p) => p.kind === "ref");
    expect(refs.map((p) => `${p.field}=${p.value}`)).toEqual(["OffsetMainAccountId=9999"]);
    expect(refs[0].item).toBe("gl:mach");
  });

  it("keeps a group the new company already has with other values", () => {
    const g = ev({ source: [{ GroupId: "G1", Name: "Plant" }], sourceCount: 1, there: { NEW1: [{ GroupId: "G1", Name: "Machinery" }] }, model: model("GroupId").concat([{ name: "Name", label: "Name", type: "String", required: false, key: false }]) });
    const grp = stateOf({ ...fixture({}, { "fa:grp": g }), answers: COPY }, "grp");
    expect(grp.compared!.counts.differs).toBe(1);
    expect(writesOf(grp.compared!, () => "d365").update).toEqual([]);
    expect(writesOf(grp.compared!, () => "d365").insert).toEqual([]);
  });
});

describe("the names read on the live system", () => {
  it("uses D365's own entity and list names", () => {
    const named = (id: string) => { const x = FA.steps.find((y) => y.id === id); return x?.kind === "entity" ? `${x.entity.name} > ${x.entity.set}` : null; };
    expect(["dep", "book", "grp", "gbs", "ppl", "ppd", "par", "abook"].map(named)).toEqual([
      "DepreciationProfile > DepreciationProfiles", "FixedAssetValueModel > FixedAssetValueModels", "FixedAssetGroup > FixedAssetGroups",
      "FixedAssetGroupValueModelSetup > FixedAssetGroupValueModelSetups", "FixedAssetPostingProfile > FixedAssetPostingProfiles",
      "FixedAssetPostingProfileDisposal > FixedAssetPostingProfileDisposals", "AssetParameter > AssetParameters", "FixedAssetBookV2 > FixedAssetBooksV2",
    ]);
  });
});
