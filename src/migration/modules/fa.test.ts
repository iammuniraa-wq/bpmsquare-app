import { describe, expect, it } from "vitest";
import { buildPicture, cardsOf, resolveEffects, type CardsInput, type Decision } from "./cards";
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
  it("asks the assets once the set-up is copied, and their values only once the assets are brought", () => {
    expect(FA.questions.map((q) => q.key)).toEqual(["scope", "assets", "values"]);
    expect(cardsOf(fixture()).map((c) => c.id).filter((id) => id.startsWith("decide:fa:"))).toEqual(["decide:fa:scope"]);
    const copied = cardsOf({ ...fixture(), answers: [answer("scope", "Copy")] }).map((c) => c.id);
    expect(copied).toContain("decide:fa:assets");
    expect(copied).not.toContain("decide:fa:values");
    expect(cardsOf({ ...fixture(), answers: [answer("scope", "Copy"), answer("assets", "Bring them")] }).map((c) => c.id)).toContain("decide:fa:values");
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
        if (q.key === "values") others.push(answer("assets", "Bring them"));
        const item = stateOf({ ...fixture(), answers: [...others, answer(q.key, value)] }, s.id);
        expect(item.state === "off", `${s.id} with ${q.key} = ${value}`).toBe((q.offWhen ?? []).includes(value));
      }
    }
    for (const id of ["asset", "abook"]) expect(step(id).on, id).toBe("assets");
    expect(step("open").on).toBe("values");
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
    for (const [a, b] of [["dep", "gbs"], ["grp", "gbs"], ["grp", "ppl"], ["ppl", "ppd"], ["ppl", "gbs"], ["grp", "asset"], ["gbs", "asset"], ["loc", "asset"], ["cond", "asset"], ["asset", "abook"]]) {
      expect(at(a), `${a} is planned`).toBeGreaterThanOrEqual(0);
      expect(at(a), `${a} before ${b}`).toBeLessThan(at(b));
    }
    expect(all.indexOf("gl:mach")).toBeLessThan(at("ppl"));
  });

  it("keeps the opening values by hand", () => {
    expect(howOf(step("open"), { listFound: true, planned: 3, writable: null })).toBe("hand");
    expect(howOf(step("grp"), { listFound: true, planned: 3, writable: null })).toBe("odata");
    expect(howOf(step("par"), { listFound: true, planned: 1, writable: null })).toBe("checked");
  });
});

describe("company values", () => {
  const seq = (there: string[]): ItemEvidence => ev({ source: [{ NumberSequenceCode: "FA_SRC" }], sourceCount: 1, there: { NEW1: there.map((NumberSequenceCode) => ({ NumberSequenceCode })) } });

  it("gives a group the new company's number sequence, and asks when the new company has none", () => {
    const grp = [{ FixedAssetGroupId: "G1", NumberSequenceCode: "FA_SRC" }];
    const ok = stateOf({ ...fixture({ "fa:grp": grp }, { "gl:seq": seq(["FA_NEW1"]) }), answers: COPY }, "grp");
    expect(ok.plan!.rows[0].NumberSequenceCode).toBe("FA_NEW1");
    expect(ok.plan!.problems.filter((p) => p.kind === "ref")).toEqual([]);
    const lacking = stateOf({ ...fixture({ "fa:grp": grp }, { "gl:seq": seq(["OTHER"]) }), answers: COPY }, "grp");
    expect(lacking.plan!.problems.filter((p) => p.kind === "ref").map((p) => p.value)).toEqual(["FA_NEW1"]);
  });

  it("keeps a sequence code that names no company when the new company has that very code", () => {
    const grp = [{ FixedAssetGroupId: "01-LAND", NumberSequenceCode: "01-LAND" }];
    const item = stateOf({ ...fixture({ "fa:grp": grp }, { "gl:seq": seq(["01-LAND"]) }), answers: COPY }, "grp");
    expect(item.plan!.rows[0].NumberSequenceCode).toBe("01-LAND");
    expect(item.plan!.problems).toEqual([]);
  });

  it("makes a group without a sequence when the new company has none, and never creates one", () => {
    const grp: Row[] = [{ FixedAssetGroupId: "01-LAND", NumberSequenceCode: "01-LAND", AutonumberFixedAssets: "Yes" }, { FixedAssetGroupId: "04-MACH", NumberSequenceCode: "" }];
    const input = { ...fixture({ "fa:grp": grp }, { "gl:seq": seq(["OTHER_NEW1"]) }), answers: COPY };
    const card = cardsOf(input).find((c) => c.id === "fix:fa:grp:NumberSequenceCode:per_company:NEW1")!;
    expect(card.blocks).toBe(true);
    expect(card.options[0].label).toBe("Leave it empty");
    const effects = resolveEffects(card, card.options[0].id)!;
    const decision: Decision = { card: card.id, option: card.options[0].id, detail: { effects }, at: "2026-12-30" };
    const item = stateOf({ ...input, decisions: [decision] }, "grp");
    expect(item.plan!.problems).toEqual([]);
    expect(item.plan!.rows.map((r) => [r.FixedAssetGroupId, r.NumberSequenceCode, r.AutonumberFixedAssets ?? ""])).toEqual([["01-LAND", "", "No"], ["04-MACH", "", ""]]);
  });

  it("finds a posting line whose account is not in the new company's chart", () => {
    const mach = ev({ source: [{ ChartOfAccounts: "C", MainAccountId: "1000" }], sourceCount: 1, there: { NEW1: [{ ChartOfAccounts: "C", MainAccountId: "1000" }] } });
    const lines = [{ PostingProfileId: "P", TransactionType: "Acquisition", ValueModelId: "SL", AccountGroupings: "All", AccountRelation: "", MainAccountIdDisplayValue: "1000", OffsetMainAccountIdDisplayValue: "9999" }];
    const ppl = stateOf({ ...fixture({ "fa:ppl": lines }, { "gl:mach": mach }), answers: COPY }, "ppl");
    const refs = ppl.plan!.problems.filter((p) => p.kind === "ref");
    expect(refs.map((p) => `${p.field}=${p.value}`)).toEqual(["OffsetMainAccountIdDisplayValue=9999"]);
    expect(refs[0].item).toBe("gl:mach");
  });

  it("keeps a group the new company already has with other values", () => {
    const g = ev({ source: [{ FixedAssetGroupId: "G1", Name: "Plant" }], sourceCount: 1, there: { NEW1: [{ FixedAssetGroupId: "G1", Name: "Machinery" }] }, model: model("FixedAssetGroupId").concat([{ name: "Name", label: "Name", type: "String", required: false, key: false }]) });
    const grp = stateOf({ ...fixture({}, { "fa:grp": g }), answers: COPY }, "grp");
    expect(grp.compared!.counts.differs).toBe(1);
    expect(writesOf(grp.compared!, () => "d365").update).toEqual([]);
    expect(writesOf(grp.compared!, () => "d365").insert).toEqual([]);
  });

  it("brings an asset and its books without their values", () => {
    const books = [{ FixedAssetNumber: "A1", BookId: "SL", ServiceLife: 5, DepreciationProfile: "SRL", AcquisitionPrice: 1200, NetBookValue: 800, ScrapValue: 10, Status: "Open", LastDepreciationDate: "2026-11-30" }];
    const all = [answer("scope", "Copy"), answer("assets", "Bring them")];
    const abook = stateOf({ ...fixture({ "fa:abook": books }), answers: all }, "abook");
    expect(abook.plan!.rows[0]).toEqual({ FixedAssetNumber: "A1", BookId: "SL", ServiceLife: 5, DepreciationProfile: "SRL", dataAreaId: "NEW1" });
    expect(stateOf({ ...fixture(), answers: [...all, answer("values", "Leave out")] }, "open").state).toBe("off");
  });

  it("leaves the Brazil-only tax fields out of an asset, so D365 fills its own", () => {
    const assets = [{ FixedAssetNumber: "A1", Name: "Crane", AssetGroup: "G1", ExceptionTaxationRateDenominator: 0, ExceptionTaxationRate: 0, TaxationCodeForPIS: "", FiscalEstablishmentId: "", OutgoingICMS: "No" }];
    const all = [answer("scope", "Copy"), answer("assets", "Bring them")];
    const row = stateOf({ ...fixture({ "fa:asset": assets }), answers: all }, "asset").plan!.rows[0];
    expect(Object.keys(row).filter((k) => /Taxation|Fiscal|ICMS/.test(k))).toEqual([]);
    expect(row.FixedAssetNumber).toBe("A1");
  });
});

// The account map of a copy into a new chart: lines for one asset group come before the line for every group.
const MAP = [
  ["10101004", "04-MACH", "12010005"], ["10102004", "04-MACH", "12020005"],
  ["10101004", "09-CRAN", "12010007"], ["10102004", "09-CRAN", "12020007"],
  ["10101009", "09-VHCL", "12010012"], ["10102009", "09-VHCL", "12020012"],
  ["50901004", "", "62010001"], ["50901002", "", "62010001"],
].map(([OldAccount, Group, NewAccount]) => ({ OldAccount, Group, NewAccount }));

describe("accounts translated by asset group", () => {
  const mapped = (source: Partial<Record<string, Row[]>>, map: Row[] = MAP): CardsInput => fixture(source, { "gl:amap": ev({ source: [], sourceCount: 0, file: map, fileByUser: true }) });
  const pl = (o: Partial<Row>): Row => ({ PostingProfileId: "FAPP", ValueModelId: "SL", AccountGroupings: "GroupId", OffsetMainAccountIdDisplayValue: "", ...o });
  const plan = (input: CardsInput, id: string) => stateOf({ ...input, answers: COPY }, id).plan!;
  const accountProblems = (input: CardsInput, id: string) => plan(input, id).problems.filter((p) => p.kind === "account");

  it("holds the map in the cockpit: never read, never written, shown as it is", () => {
    const v = buildPicture({ ...mapped({}), answers: COPY }).items.find((i) => i.id === "gl:amap" && i.company === "NEW1")!;
    expect(v.state).toBe("checked");
    expect(v.records).toBe(MAP.length);
    expect(v.counts.same).toBe(MAP.length);
  });

  it("sends a crane's acquisition to the cranes account, and a machine's to plant and machinery", () => {
    const lines = [pl({ TransactionType: "Acquisition", AccountRelation: "09-CRAN", MainAccountIdDisplayValue: "10101004" }), pl({ TransactionType: "Acquisition", AccountRelation: "04-MACH", MainAccountIdDisplayValue: "10101004" })];
    const p = plan(mapped({ "fa:ppl": lines }), "ppl");
    expect(p.rows.map((r) => [r.AccountRelation, r.MainAccountIdDisplayValue])).toEqual([["09-CRAN", "12010007"], ["04-MACH", "12010005"]]);
    expect(p.problems.filter((x) => x.kind === "account")).toEqual([]);
  });

  it("translates both sides of a vehicle's disposal line with its group", () => {
    const lines = [{ PostingProfileId: "FAPP", SaleOrScrap: "Sale", ValueModelId: "SL", AccountGroupings: "GroupId", AccountRelation: "09-VHCL", PostValue: "AccumulatedDepreciation", MainAccountIdDisplayValue: "10102009", OffsetMainAccountIdDisplayValue: "50901004" }];
    const p = plan(mapped({ "fa:ppd": lines }), "ppd");
    expect([p.rows[0].MainAccountIdDisplayValue, p.rows[0].OffsetMainAccountIdDisplayValue]).toEqual(["12020012", "62010001"]);
  });

  it("uses the line for every group on a line for all groups", () => {
    const lines = [pl({ TransactionType: "DisposalScrap", AccountGroupings: "All", AccountRelation: "", MainAccountIdDisplayValue: "50901002" })];
    expect(plan(mapped({ "fa:ppl": lines }), "ppl").rows[0].MainAccountIdDisplayValue).toBe("62010001");
  });

  it("never sends an old account the map does not translate for that group: a card asks", () => {
    const lines = [pl({ TransactionType: "Depreciation", AccountRelation: "09-CRAN", MainAccountIdDisplayValue: "50601004" }), pl({ TransactionType: "Acquisition", AccountGroupings: "All", AccountRelation: "", MainAccountIdDisplayValue: "10101004" })];
    const input = mapped({ "fa:ppl": lines });
    expect(accountProblems(input, "ppl").map((p) => p.value)).toEqual(["50601004 (09-CRAN)", "10101004"]);
    const card = cardsOf({ ...input, answers: COPY }).find((c) => c.id === "fix:fa:ppl:MainAccountIdDisplayValue:account")!;
    expect(card.blocks).toBe(true);
    expect(card.recommended).toBe(false);
    expect(card.options.map((o) => o.label)).toEqual(["Add them to the account map", "Leave these 2 out", "I set it up in D365"]);
    expect(card.options[0].effects).toEqual([{ do: "open", panel: "item", item: "gl:amap" }]);
    expect(stateOf({ ...input, answers: COPY }, "ppl").state).toBe("asks");
  });

  it("asks when the map gives one old account two new ones for the same group", () => {
    const lines = [pl({ TransactionType: "Acquisition", AccountRelation: "09-CRAN", MainAccountIdDisplayValue: "10101004" })];
    const twice = [...MAP, { OldAccount: "10101004", Group: "09-CRAN", NewAccount: "12010011" }];
    expect(accountProblems(mapped({ "fa:ppl": lines }, twice), "ppl")[0].message).toContain("two new accounts");
  });

  it("translates nothing from a map file whose columns were not mapped: every account asks", () => {
    const lines = [pl({ TransactionType: "Acquisition", AccountRelation: "09-CRAN", MainAccountIdDisplayValue: "10101004" })];
    expect(accountProblems(mapped({ "fa:ppl": lines }, [{ Account: "12010007" }]), "ppl").map((p) => p.value)).toEqual(["10101004 (09-CRAN)"]);
  });

  it("copies the accounts as they are when the project has no map", () => {
    const lines = [pl({ TransactionType: "Acquisition", AccountRelation: "09-CRAN", MainAccountIdDisplayValue: "10101004" })];
    const p = plan(fixture({ "fa:ppl": lines }), "ppl");
    expect(p.rows[0].MainAccountIdDisplayValue).toBe("10101004");
    expect(p.problems.filter((x) => x.kind === "account")).toEqual([]);
  });
});

describe("the names read on the live system", () => {
  it("uses D365's own entity and list names", () => {
    const named = (id: string) => { const x = FA.steps.find((y) => y.id === id); return x?.kind === "entity" ? `${x.entity.name} > ${x.entity.set}` : null; };
    expect(["dep", "grp", "gbs", "ppl", "ppd", "par", "asset", "abook"].map(named)).toEqual([
      "DepreciationProfile > DepreciationProfiles", "FixedAssetGroup > FixedAssetGroups", "FixedAssetGroupValueModelSetup > FixedAssetGroupValueModelSetups",
      "FixedAssetPostingProfile > FixedAssetPostingProfiles", "FixedAssetPostingProfileDisposal > FixedAssetPostingProfileDisposals", "AssetParameter > AssetParameters",
      "FixedAsset > FixedAssets", "FixedAssetBookV2 > FixedAssetBooksV2",
    ]);
  });

  it("has no item for the book itself: it is a tick, because D365 gives no list of books", () => {
    expect(FA.steps.some((x) => x.kind === "entity" && x.entity.set === "FixedAssetValueModels")).toBe(false);
    const hand = FA.steps.find((x) => x.id === "hand");
    expect(hand?.kind === "manual" && hand.items.map((i) => i.id)).toContain("book");
  });
});

// PCBC, 2026-12-30: 25 assets refused because the new company had none of the asset locations the assets name.
describe("the lists an asset names", () => {
  const BRING = [answer("scope", "Copy"), answer("assets", "Bring them")];
  const assets = [{ FixedAssetNumber: "A1", AssetLocationId: "CLINIC", AssetConditionId: "NEW" }, { FixedAssetNumber: "A2", AssetLocationId: "CAMP", AssetConditionId: "USED" }];
  const locations = [{ Location: "CLINIC" }, { Location: "CAMP" }, { Location: "STORE" }];
  const read = (rows: Row[], m: ItemEvidence["model"]): ItemEvidence => ev({ source: rows, sourceCount: rows.length, there: { NEW1: [] }, model: m });
  const plain = (name: string) => ({ name, label: name, type: "String", required: false, key: false });
  const input = (): CardsInput => ({
    ...fixture({}, {
      "fa:asset": read(assets, [...model("FixedAssetNumber"), plain("AssetLocationId"), plain("AssetConditionId")]),
      "fa:loc": read(locations, model("Location")),
      "fa:cond": read([{ Condition: "NEW" }, { Condition: "USED" }], model("Condition")),
    }),
    answers: BRING,
  });

  it("copies the asset locations and conditions before the assets, per company, with the assets", () => {
    for (const id of ["loc", "cond"]) {
      const s = step(id);
      expect(s.kind === "entity" && s.entity.scope).toBe("co");
      expect(s.kind === "entity" && s.on).toBe("assets");
      expect(stateOf({ ...input(), answers: [answer("scope", "Copy"), answer("assets", "Leave out")] }, id).state).toBe("off");
    }
    const a = step("asset");
    expect(a.kind === "entity" && a.after).toEqual(expect.arrayContaining(["fa:loc", "fa:cond"]));
    expect(a.kind === "entity" && a.entity.refs?.map((r) => r.item)).toEqual(["fa:loc", "fa:cond"]);
  });

  it("asks to create the missing location like in the source, shows what D365 said, and opens the assets", () => {
    const refusals = [{ module: "fa" as const, step: "asset", company: "NEW1", kind: "missing_ref" as const, records: [
      { key: "a1", status: 400, message: "Location CLINIC does not exist." }, { key: "a2", status: 400, message: "Location CAMP does not exist." },
    ] }];
    const card = cardsOf({ ...input(), load: { refusals } }).find((c) => c.id === "refusal:fa:asset:NEW1")!;
    expect(card.title).toContain("fixed asset locations");
    expect(card.why).toBe("D365 says: Location CLINIC does not exist.");
    expect(card.options[0].label).toBe("Create it, like in Source company");
    expect(card.options[0].effects[0]).toEqual({ do: "add", item: "fa:loc", keys: ["CLINIC", "CAMP"], from: "d365" });
    expect(card.look?.[0]).toEqual({ label: "Fixed assets", value: "2 refused", item: "fa:asset" });
    expect(card.look?.[1]).toMatchObject({ label: "a1", note: "Location CLINIC does not exist.", item: "fa:asset" });
  });
});
