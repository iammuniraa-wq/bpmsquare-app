import { describe, expect, it } from "vitest";
import { buildPicture, cardsOf, resolveEffects, type CardsInput, type Decision } from "./cards";
import type { Row } from "./compare";
import type { ContextFacts } from "./context";
import { contextMark, contextState, numberedItems } from "./context";
import { MODULES, MODULE_BY_ID } from "./defs";
import { floorOf } from "./floors";
import { switchedOn } from "./gate";
import { howOf } from "./how";
import { loadPlan, type LoadItem } from "./loadPlan";
import { hasMasked, isMasked, maskRow, maskValue } from "./mask";
import { emptyEvidence, type ItemEvidence } from "./plan";
import type { Answer, ModuleId, StepDef } from "./types";

// Made-up companies and vendors only: SRC copied to NEW1 inside one D365.
const defs = MODULES.filter((m) => m.available);
const AP = MODULE_BY_ID.ap;
const step = (id: string): StepDef => AP.steps.find((s) => s.id === id)!;
const SRC = { code: "SRC", name: "Source company" };
const NEW1 = { code: "NEW1", name: "New one" };
const ev = (over: Partial<ItemEvidence> = {}): ItemEvidence => ({ ...emptyEvidence(), listFound: true, ...over });

const VENDORS: Row[] = [
  { VendorAccountNumber: "V1", VendorOrganizationName: "One", VendorGroupId: "G1", SalesTaxGroupCode: "TX", BankAccountId: "B1", AddressStreet: "x", DefaultOffsetAccount: "200100" },
  { VendorAccountNumber: "V2", VendorOrganizationName: "Two", VendorGroupId: "G1", SalesTaxGroupCode: "TX" },
  { VendorAccountNumber: "V3", VendorOrganizationName: "Three", VendorGroupId: "G1" },
];
const IBAN = "GB29NWBK60161331926819";
const BANKS: Row[] = [
  { VendorAccountNumber: "V1", VendorBankAccountId: "B1", BankName: "Bank", IBAN, BankAccountNumber: "31926819", SWIFTCode: "NWBKGB2L" },
  { VendorAccountNumber: "V3", VendorBankAccountId: "B3", BankName: "Bank", IBAN: "DE89370400440532013000" },
];

function fixture(source: Partial<Record<string, Row[]>> = {}, over: Partial<Record<string, ItemEvidence>> = {}): CardsInput {
  const evidence: Record<string, ItemEvidence> = {};
  const base: Record<string, Row[]> = {
    "ap:vend": VENDORS, "ap:grp": [{ VendorGroupId: "G1", TaxGroup: "TX" }], "ap:bank": BANKS,
    "gl:taxg": [{ TaxGroupCode: "TX" }],
  };
  for (const m of defs) for (const s of m.steps) {
    if (s.kind === "questions") continue;
    const id = `${m.id}:${s.id}`;
    const rows = source[id] ?? base[id] ?? [];
    evidence[id] = over[id] ?? (s.kind === "entity" ? ev({ source: rows, sourceCount: rows.length, there: { NEW1: id === "gl:taxg" ? rows : [] } }) : ev({ source: [], sourceCount: 0 }));
  }
  return { defs, start: "copy", source: SRC, targets: [NEW1], sameSystem: true, setup: { sqlReady: true, connected: true, sourceConnected: true, read: true, daySet: true }, evidence, answers: [], decisions: [] };
}
const answer = (key: string, value: string, module: ModuleId = "ap"): Answer & { module: ModuleId } => ({ module, key, value, source: { kind: "user" } });
const BRING = [answer("vendors", "Bring them"), answer("which", "All vendors")];
const stateOf = (input: CardsInput, id: string) => buildPicture(input).items.find((i) => i.id === `ap:${id}` && i.company === "NEW1")!;
const vendorRows = (input: CardsInput): Row[] => stateOf(input, "vend").plan?.rows ?? [];

describe("the questions of the vendor floor", () => {
  it("asks the vendors first, and which, how numbered and the bank accounts only once they are brought", () => {
    expect(AP.questions.map((q) => q.key)).toEqual(["vendors", "which", "number", "tax", "posting", "bank", "cashdisc", "openbal", "workflow"]);
    const first = cardsOf(fixture()).map((c) => c.id).filter((id) => id.startsWith("decide:ap:"));
    expect(first).toContain("decide:ap:vendors");
    expect(first).not.toContain("decide:ap:bank");
    const brought = cardsOf({ ...fixture(), answers: [answer("vendors", "Bring them")] }).map((c) => c.id);
    for (const k of ["which", "number", "bank"]) expect(brought, k).toContain(`decide:ap:${k}`);
  });

  it("recommends keeping the client's decisions open: no bank accounts, posting held, tax left empty", () => {
    const q = (k: string) => AP.questions.find((x) => x.key === k)!;
    expect(q("bank").standard).toBe("Do not copy");
    expect(q("bank").offWhen).toEqual(["Do not copy"]);
    expect(q("posting").standard).toBe("Hold");
    expect(q("tax").standard).toBe("Leave empty for now");
    expect(q("which").standard).toBe("Only the ones its records name");
  });
});

describe("vendor bank accounts", () => {
  it("are off when the answer is Do not copy, and never ready while the question is open", () => {
    for (const id of ["bank", "vbank"]) {
      expect(stateOf({ ...fixture(), answers: [...BRING, answer("bank", "Do not copy")] }, id).state, id).toBe("off");
      expect(["ready", "loaded"], id).not.toContain(stateOf({ ...fixture(), answers: BRING }, id).state);
    }
  });

  it("are read only after a person answered Copy them", () => {
    const answers = (bank: string | null) => new Map<string, string>([["vendors", "Bring them"], ...(bank ? [["bank", bank] as [string, string]] : [])]);
    for (const id of ["bank", "vbank"]) {
      expect(switchedOn(AP, step(id), answers(null)), id).toBe(false);
      expect(switchedOn(AP, step(id), answers("Do not copy")), id).toBe(false);
      expect(switchedOn(AP, step(id), answers("Copy them")), id).toBe(true);
      expect(switchedOn(AP, step(id), new Map([["vendors", "Leave out"], ["bank", "Copy them"]])), id).toBe(false);
    }
  });

  it("show an account number only by its last characters, everywhere", () => {
    expect(hasMasked(step("bank") as never)).toBe(true);
    for (const f of ["IBAN", "BankAccountNumber", "SWIFTCode", "RoutingNumber"]) expect(isMasked(step("bank") as never, f), f).toBe(true);
    expect(isMasked(step("bank") as never, "BankName")).toBe(false);
    const shown = maskRow(step("bank") as never, { ...BANKS[0] });
    expect(shown.IBAN).toBe("•••• 6819");
    expect(shown.SWIFTCode).toBe("•••• GB2L");
    expect(shown.BankName).toBe("Bank");
    expect(JSON.stringify(shown)).not.toContain("GB29");
    expect(maskValue("")).toBe("");
    expect(maskValue("12345")).toBe("••••");
  });

  it("send a bank account only with a vendor that goes, and the default bank account after the bank accounts", () => {
    const input = { ...fixture({ "fa:asset": [{ FixedAssetNumber: "A1", InsuranceVendor: "V1" }] }), answers: [answer("vendors", "Bring them"), answer("which", "Only the ones its records name"), answer("bank", "Copy them"), answer("scope", "Copy", "fa"), answer("assets", "Bring them", "fa")] };
    expect(stateOf(input, "bank").plan!.rows.map((r) => r.VendorBankAccountId)).toEqual(["B1"]);
  });
});

describe("what a vendor carries", () => {
  it("leaves the tax group out until the client says keep it, and then asks for it like any reference", () => {
    for (const a of [[], [answer("tax", "Leave empty for now")]]) {
      const rows = vendorRows({ ...fixture(), answers: [...BRING, ...a] });
      expect(rows.length).toBe(3);
      expect(rows.some((r) => "SalesTaxGroupCode" in r)).toBe(false);
    }
    const kept = vendorRows({ ...fixture(), answers: [...BRING, answer("tax", "Keep the old group")] });
    expect(kept.find((r) => r.VendorAccountNumber === "V1")!.SalesTaxGroupCode).toBe("TX");
  });

  it("never sends the default bank account, the address, the contact or the posting offset with a vendor", () => {
    for (const r of vendorRows({ ...fixture(), answers: [...BRING, answer("bank", "Copy them")] })) {
      for (const f of ["BankAccountId", "AddressStreet", "DefaultOffsetAccount"]) expect(f in r, f).toBe(false);
    }
  });

  it("takes only the vendors the fixed assets name, and waits for the assets to be read", () => {
    const only = [answer("vendors", "Bring them"), answer("which", "Only the ones its records name"), answer("scope", "Copy", "fa"), answer("assets", "Bring them", "fa")];
    const named = { ...fixture({ "fa:asset": [{ FixedAssetNumber: "A1", InsuranceVendor: "v2" }, { FixedAssetNumber: "A2", InsuranceVendor: "" }] }), answers: only };
    expect(vendorRows(named).map((r) => r.VendorAccountNumber)).toEqual(["V2"]);
    const unread = fixture({}, { "fa:asset": emptyEvidence() });
    const waiting = stateOf({ ...unread, answers: only }, "vend");
    expect(waiting.plan!.rows).toEqual([]);
    expect(waiting.plan!.problems.map((p) => p.kind)).toContain("waits");
    expect(vendorRows({ ...fixture(), answers: BRING }).length).toBe(3);
  });

  it("is keyed by hand when the client wants a new sequence", () => {
    expect(stateOf({ ...fixture(), answers: [...BRING, answer("number", "New sequence")] }, "vend").how).toBe("hand");
    expect(stateOf({ ...fixture(), answers: [...BRING, answer("number", "Keep old numbers")] }, "vend").how).not.toBe("hand");
  });
});

describe("the set-up of the vendor floor", () => {
  it("leaves the posting profiles off while posting is held, and by hand when copied", () => {
    expect(stateOf({ ...fixture(), answers: [answer("posting", "Hold")] }, "pp").state).toBe("off");
    expect(stateOf({ ...fixture(), answers: [answer("posting", "Copy with the account map")] }, "pp").how).toBe("hand");
  });

  it("keeps the opening balances by hand and the parameters as a check", () => {
    expect(howOf(step("open"), { listFound: true, planned: 3, writable: null })).toBe("hand");
    expect(howOf(step("par"), { listFound: true, planned: 1, writable: null })).toBe("checked");
  });

  it("loads groups, vendors, bank accounts and default bank accounts in that order", () => {
    const items: LoadItem[] = [];
    for (const m of defs) m.steps.forEach((s, n) => {
      if (s.kind === "questions" || s.kind === "manual") return;
      items.push({ id: `${m.id}:${s.id}`, floor: s.floor ?? floorOf(s, m.id), state: "ready", how: "odata", order: n, after: [...(s.after ?? [])], reconcile: s.kind === "reconcile" });
    });
    const all = loadPlan(items).map((i) => i.id);
    const at = (id: string) => all.indexOf(id);
    for (const [a, b] of [["gl:taxg", "ap:grp"], ["ap:terms", "ap:grp"], ["ap:grp", "ap:vend"], ["ap:mop", "ap:vend"], ["ap:vend", "ap:bank"], ["ap:bank", "ap:vbank"], ["ap:vend", "ap:open"]]) {
      expect(at(a), `${a} is planned`).toBeGreaterThanOrEqual(0);
      expect(at(a), `${a} before ${b}`).toBeLessThan(at(b));
    }
  });

  it("never names the source company in a plan", () => {
    const p = buildPicture({ ...fixture(), answers: [...BRING, answer("bank", "Copy them"), answer("tax", "Keep the old group")] });
    for (const it of p.items.filter((i) => i.module === "ap")) for (const r of it.plan?.rows ?? []) expect(r.dataAreaId ?? "NEW1", it.id).toBe("NEW1");
  });
});

describe("the company check before the first numbered record", () => {
  const facts = (company: string | null, over: Partial<ContextFacts> = {}): ContextFacts => ({
    at: "2026-12-30T10:00:00Z", system: "test", user: "Integration (ABC)", company, how: company ? "session" : null, message: company ? null : "D365 did not say.",
    sequences: { NEW1: { VendAccount: { code: "VEND_NEW1", manual: true }, AssetId: { code: null, manual: null } } }, ...over,
  });
  const all = [...BRING, answer("bank", "Do not copy"), answer("number", "Keep old numbers"), answer("tax", "Leave empty for now"), answer("posting", "Hold")];
  const ready = (context: ContextFacts | null): CardsInput => ({ ...fixture(), answers: all, context });
  const card = (input: CardsInput) => cardsOf(input).find((c) => c.rule === "context");

  it("names fixed assets and vendors as the items D365 numbers", () => {
    expect(numberedItems(defs).map((n) => n.id).sort()).toEqual(["ap:vend", "fa:asset"]);
  });

  it("is shown and blocks the vendors even when the companies agree, until a person says go on", () => {
    const c = card(ready(facts("NEW1")))!;
    expect(c.blocks).toBe(true);
    expect(c.company).toBe("NEW1");
    expect(c.options.map((o) => o.id)).toEqual(["yes", "again"]);
    expect(c.look?.map((l) => l.value)).toEqual(expect.arrayContaining(["Integration (ABC)", "NEW1", "VEND_NEW1"]));
    expect(stateOf(ready(facts("NEW1")), "vend").state).toBe("asks");
    const effects = resolveEffects(c, "yes")!;
    expect(effects).toEqual([{ do: "ack" }]);
    const decided: Decision = { card: c.id, option: "yes", detail: { effects }, at: "2026-12-30" };
    const after = { ...ready(facts("NEW1")), decisions: [decided] };
    expect(card(after)).toBeUndefined();
  });

  it("blocks with plain choices when the connection works in another company", () => {
    const c = card(ready(facts("SRC")))!;
    expect(contextState(facts("SRC"), "NEW1")).toBe("differs");
    expect(c.blocks).toBe(true);
    expect(c.options.map((o) => o.id)).toEqual(["again", "accept"]);
  });

  it("becomes a check a person ticks when the company cannot be read, or is not read yet", () => {
    for (const f of [facts(null), null]) {
      const c = card(ready(f))!;
      expect(c.options.map((o) => o.id)).toEqual(["again", "checked"]);
      expect(c.blocks).toBe(true);
    }
    expect(resolveEffects(card(ready(null))!, "again")).toEqual([{ do: "recheck" }]);
  });

  it("asks again when a new reading says something else", () => {
    expect(contextMark(facts("NEW1"), "NEW1", ["VendAccount"])).toBe(contextMark({ ...facts("NEW1"), at: "2026-12-31T00:00:00Z" }, "NEW1", ["VendAccount"]));
    expect(contextMark(facts("NEW1"), "NEW1", ["VendAccount"])).not.toBe(contextMark(facts("SRC"), "NEW1", ["VendAccount"]));
    const c = card(ready(facts("NEW1")))!;
    const decided: Decision = { card: c.id, option: "yes", detail: { effects: [{ do: "ack" }] }, at: "2026-12-30" };
    expect(card({ ...ready(facts("SRC")), decisions: [decided] })).toBeDefined();
  });

  it("is not asked while nothing numbered goes", () => {
    expect(card({ ...fixture(), answers: [answer("vendors", "Leave out")], context: facts("SRC") })).toBeUndefined();
  });
});
