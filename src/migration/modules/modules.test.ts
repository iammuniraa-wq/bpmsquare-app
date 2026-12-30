import { describe, expect, it } from "vitest";
import { OBJECT_BY_ID } from "../model/objects";
import { baseName, kindOfName, placeData } from "./classify";
import { MODULES, MODULE_BY_ID, isModuleId } from "./defs";
import { AR_MODULE } from "./defs/ar";
import { answerOf, isOff, loadGate, needsOf, openQuestions, prefillRows, stepStatus, summarise, waitsFor, type Context } from "./engine";
import { exactMapping, fieldsOf, mapAndCheck, mergeRules } from "./entity";
import { dataEvidence, docAnswers, mayReplace, sourceChip } from "./evidence";
import { candidates, toProfiles } from "./posting";
import { reconcile, type ReconInput } from "./recon";
import { MODULE_IDS, type Answer, type StepDef, type StepRow } from "./types";
import { blankStep } from "./store";

const AR = MODULE_BY_ID.ar;
const user = (key: string, value: string | null): [string, Answer] => [key, { key, value, source: { kind: "user" } }];
const ctx = (answers: [string, Answer][] = [], steps: [string, StepRow][] = [], cutover: string | null = "2026-12-31"): Context => ({ answers: new Map(answers), steps: new Map(steps), objects: new Map(), cutover });
const ALL_YES = AR.questions.map((q) => user(q.key, q.options[0]));

describe("module definitions", () => {
  it("lists every module id once, with AR and Projects built", () => {
    expect(MODULES.map((m) => m.id).sort()).toEqual([...MODULE_IDS].sort());
    expect(MODULES.filter((m) => m.available).map((m) => m.id)).toEqual(["gl", "inv", "hr", "fa", "ap", "ar", "pma", "wf"]);
    expect(isModuleId("ar")).toBe(true);
    expect(isModuleId("nope")).toBe(false);
  });

  it("has unique ids, and every on / needs / prefill / object / prereq points at something real", () => {
    const ids = AR.steps.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = new Set(AR.questions.map((q) => q.key));
    expect(keys.size).toBe(AR.questions.length);
    for (const s of AR.steps) {
      if (s.on) expect(keys.has(s.on), `${s.id}.on`).toBe(true);
      for (const k of s.needs ?? []) expect(keys.has(k), `${s.id}.needs`).toBe(true);
      if (s.kind === "object") expect(OBJECT_BY_ID[s.object], `${s.id} object`).toBeDefined();
      if (s.kind === "entity") {
        const names = s.entity.fields.map((f) => f.name);
        expect(new Set(names).size, `${s.id} field names`).toBe(names.length);
        // A single record per company (shape "one") is found by its company, so it has no key field.
        if (s.entity.shape !== "one") expect(s.entity.fields.some((f) => f.key), `${s.id} has a key`).toBe(true);
        for (const p of s.entity.prefill ?? []) {
          for (const k of Object.keys(p.values)) expect(names, `${s.id} prefill ${k}`).toContain(k);
          if (p.when) {
            const q = AR.questions.find((x) => x.key === p.when?.key);
            expect(q?.options, `${s.id} prefill answer`).toContain(p.when.is);
          }
        }
      }
      if (s.kind === "manual") expect(new Set(s.items.map((i) => i.id)).size).toBe(s.items.length);
    }
    for (const p of AR.prereqs) if (p.kind === "object") expect(OBJECT_BY_ID[p.object]).toBeDefined();
    for (const q of AR.questions) {
      expect(q.options.length).toBeGreaterThan(1);
      for (const r of q.data ?? []) {
        expect(ids).toContain(r.step);
        for (const a of Object.values(r.answer)) expect(q.options).toContain(a);
      }
    }
  });

  it("puts the sign-off last, the questions first, and has exactly one posting-profile step", () => {
    expect(AR.steps[0].kind).toBe("questions");
    expect(AR.steps[AR.steps.length - 1].kind).toBe("reconcile");
    expect(AR.steps.filter((s) => s.kind === "entity" && s.propose === "posting_profiles")).toHaveLength(1);
  });

  it("is built for Finance & Operations only, so a Business Central project is refused", () => {
    expect(AR.targets).toEqual(["fo"]);
  });
});

describe("answers switch steps", () => {
  const step = (id: string): StepDef => AR.steps.find((s) => s.id === id) as StepDef;

  it("interest = No makes the interest codes 'Not needed'; Yes brings them back", () => {
    expect(isOff(AR_MODULE, step("int"), ctx([user("interest", "No")]))).toBe(true);
    expect(stepStatus(AR, step("int"), ctx([user("interest", "No")]))).toMatchObject({ state: "off", label: "Not needed" });
    expect(isOff(AR_MODULE, step("int"), ctx([user("interest", "Yes")]))).toBe(false);
    expect(isOff(AR_MODULE, step("int"), ctx())).toBe(false);
  });

  it("every step with an `on` follows its question", () => {
    for (const s of AR.steps.filter((x) => x.on)) {
      expect(isOff(AR_MODULE, s, ctx([user(s.on as string, "No")])), s.id).toBe(true);
      expect(isOff(AR_MODULE, s, ctx([user(s.on as string, "Yes")])), s.id).toBe(false);
    }
  });

  it("data steps wait for the questions they depend on; steps with needs [] do not", () => {
    expect(waitsFor(AR, step("pp"), ctx())).toMatch(/Answer/);
    expect(waitsFor(AR, step("cust"), ctx())).toBeNull();
    expect(waitsFor(AR, step("grp"), ctx())).toBeNull();
    expect(waitsFor(AR, step("pp"), ctx([user("pp", "One for all")]))).toBeNull();
  });

  it("a step that reads balances waits for the cut-over day", () => {
    expect(waitsFor(AR, step("open"), ctx(ALL_YES, [], null))).toMatch(/day/);
    // An entity step waits only for the questions that switch it or fill its template, not for every question of the module.
    expect(waitsFor(AR, step("mop"), ctx())).toBeNull();
    expect(waitsFor(AR, step("cchg"), ctx())).toMatch(/Charges on invoices/);
    expect(waitsFor(AR, step("cchg"), ctx([user("charges", "Yes")]))).toBeNull();
    expect(needsOf(step("aging"))).toEqual(["aging"]);
    expect(needsOf(step("par"))).toEqual(["number"]);
    expect(waitsFor(AR, step("open"), ctx(ALL_YES))).toBeNull();
  });

  it("fills answers into the template rows", () => {
    const e = step("aging") as Extract<StepDef, { kind: "entity" }>;
    const rows = prefillRows(e, ctx([user("aging", "30 / 60 / 90 / 90+")]));
    expect(rows.map((r) => r.Interval)).toEqual(["30", "30", "30"]);
    expect(prefillRows(e, ctx())).toEqual([]);
    const par = step("par") as Extract<StepDef, { kind: "entity" }>;
    expect(prefillRows(par, ctx([user("number", "Manual")]))[0].CustomerAccountNumberSequence).toBe(answerOf(ctx([user("number", "Manual")]), "number"));
  });

  it("counts open questions and blocks the load until they are answered", () => {
    expect(openQuestions(AR, ctx())).toHaveLength(AR.questions.length);
    const gate = loadGate(AR, ctx(), new Map());
    expect(gate.ok).toBe(false);
    expect(gate.why).toMatch(/question/);
    const s = summarise(AR, ctx(ALL_YES), new Map());
    expect(s.open_questions).toBe(0);
  });

  it("a manual step counts its ticks", () => {
    const wf = step("wf") as Extract<StepDef, { kind: "manual" }>;
    const row = { ...blankStep("wf"), extra: { ticks: { [wf.items[0].id]: { by: "u", at: "2026-12-20T00:00:00Z" } } } };
    expect(stepStatus(AR, wf, ctx(ALL_YES, [["wf", row]])).label).toBe(`1 of ${wf.items.length} done`);
  });
});

describe("classifying files", () => {
  it("tells documents, data and zips apart by name", () => {
    expect(kindOfName("FRD Finance.pdf")).toBe("requirements");
    expect(kindOfName("frd.DOCX")).toBe("requirements");
    expect(kindOfName("export.zip")).toBe("archive");
    for (const n of ["a.xlsx", "a.csv", "a.xlsm", "a.tsv", "a.txt"]) expect(kindOfName(n)).toBe("data");
    expect(kindOfName("picture.png")).toBe("other");
  });

  it("drops the folder, the extension and the sort number from a name", () => {
    expect(baseName("exports/12_Customer_Master.xlsx")).toBe("Customer_Master");
  });

  it("places a file by its name, and by its headings when the name says nothing", () => {
    expect(placeData(MODULES, "Customer groups.xlsx", ["Group", "Name"]).best).toMatchObject({ module: "ar", step: "grp" });
    expect(placeData(MODULES, "x.xlsx", ["PostingProfile", "SummaryAccount", "AccountRelation"]).best).toMatchObject({ step: "pp" });
  });

  it("places an account map dropped in the Files panel on the account map, by its name or by its headings", () => {
    const cols = ["OldAccount", "Group", "NewAccount"];
    expect(placeData(MODULES, "PCBS account map.xlsx", cols).best).toMatchObject({ module: "gl", step: "amap" });
    expect(placeData(MODULES, "Accounts map.xlsx", ["Old", "New"]).best).toMatchObject({ module: "gl", step: "amap" });
    expect(placeData(MODULES, "mapping.xlsx", cols).best).toMatchObject({ module: "gl", step: "amap" });
  });

  it("does not place a file that matches nothing, or two steps equally", () => {
    expect(placeData(MODULES, "notes.xlsx", ["A", "B"]).best).toBeNull();
    expect(placeData(MODULES, "x.xlsx", ["Name"]).best).toBeNull();
  });
});

describe("evidence never comes without a citation", () => {
  const text = "6.5 Credit. The customer shall be blocked when over the limit and the order sent for approval.";
  const raw = (over: Record<string, unknown> = {}) => ({ answers: [{ module: "ar", key: "credit", value: "Block and ask approval", section: "6.5", page: 41, quote: "blocked when over the limit", ...over }] });

  it("takes an answer with an option, a section and a quote found in the text", () => {
    const r = docAnswers(MODULES, raw(), "frd.docx", text);
    expect(r.answers).toHaveLength(1);
    expect(r.answers[0].source).toMatchObject({ kind: "doc", section: "6.5", verified: true });
  });

  it("refuses an answer without a quote, without a section, with an invented option, or with a quote that is not in the text", () => {
    expect(docAnswers(MODULES, raw({ quote: "" }), "f", text).answers).toHaveLength(0);
    expect(docAnswers(MODULES, raw({ section: "" }), "f", text).answers).toHaveLength(0);
    expect(docAnswers(MODULES, raw({ value: "Maybe" }), "f", text).answers).toHaveLength(0);
    const r = docAnswers(MODULES, raw({ quote: "an invented sentence" }), "f", text);
    expect(r.answers).toHaveLength(0);
    expect(r.refused[0].why).toMatch(/quote/);
  });

  it("ignores a question or a module that does not exist, and keeps the first answer of a question", () => {
    expect(docAnswers(MODULES, raw({ key: "zzz" }), "f", text).answers).toHaveLength(0);
    expect(docAnswers(MODULES, raw({ module: "cash" }), "f", text).answers).toHaveLength(0);
    const two = { answers: [...raw().answers, ...raw({ value: "Warn only" }).answers] };
    expect(docAnswers(MODULES, two, "f", text).answers).toHaveLength(1);
    expect(docAnswers(MODULES, "garbage", "f", text).answers).toEqual([]);
  });

  it("takes a key written with its module in front, and counts a question it does not know instead of dropping it silently", () => {
    const key = raw().answers[0].key;
    const r = docAnswers(MODULES, raw({ module: "AR", key: `ar.${key}` }), "f", text);
    expect(r.answers.map((x) => x.key)).toEqual([key]);
    expect(docAnswers(MODULES, raw({ key: "zzz" }), "f", text).refused).toEqual([{ key: "zzz", why: "Not one of the questions" }]);
  });

  it("does not wait for records a rule leaves out", () => {
    const o = (skipped: number) => new Map([["customers", { id: "customers", label: "Customers", group: "master", included: true, supported: true, total: 118, ready: 86, waiting: 0, loaded: 0, failed: 0, skipped }]]) as unknown as Context["objects"];
    const step = AR.steps.find((x) => x.id === "cust") as StepDef;
    expect(stepStatus(AR, step, { ...ctx(ALL_YES), objects: o(32) }).label).toBe("Ready to approve");
    expect(stepStatus(AR, step, { ...ctx(ALL_YES), objects: o(0) }).label).toBe("86 of 118 ready");
  });

  it("marks a PDF quote as not verified, because the text is not held here", () => {
    expect(docAnswers(MODULES, raw(), "frd.pdf", null).answers[0].source).toMatchObject({ verified: false });
  });

  it("cites the file and column when the data answers a question", () => {
    const rows = [{ Currency: "SAR" }, { Currency: "USD" }, { Currency: "EUR" }];
    const out = dataEvidence(AR, "cust", "12_Customer_Master.xlsx", ["Name", "Currency"], rows);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: "multi", value: "Yes", source: { kind: "data", file: "12_Customer_Master.xlsx", column: "Currency" } });
    expect(sourceChip(out[0]).text).toBe("From data: 12_Customer_Master.xlsx, Currency");
  });

  it("says nothing when the column is not there, and 'No' when every credit limit is empty", () => {
    expect(dataEvidence(AR, "cust", "f.xlsx", ["Name"], [{ Name: "a" }])).toEqual([]);
    expect(dataEvidence(AR, "cust", "f.xlsx", ["Credit limit"], [{ "Credit limit": 0 }, { "Credit limit": null }]).find((a) => a.key === "credit")).toMatchObject({ value: "No" });
    expect(dataEvidence(AR, "cust", "f.xlsx", ["Currency"], [])).toEqual([]);
  });

  it("shows 'Not found' with no answer, and never lets a weaker source replace a stronger one", () => {
    expect(sourceChip(undefined)).toMatchObject({ text: "Not found", kind: "none" });
    const doc: Answer = { key: "k", value: "Yes", source: { kind: "doc", file: "f", section: "6.1", page: null, quote: "q", verified: true } };
    const data: Answer = { key: "k", value: "No", source: { kind: "data", file: "f", column: "c", note: "n" } };
    const me: Answer = { key: "k", value: "No", source: { kind: "user" } };
    expect(sourceChip(doc).text).toBe("FRD 6.1");
    expect(mayReplace(doc, data)).toBe(false);
    expect(mayReplace(data, doc)).toBe(true);
    expect(mayReplace(me, doc)).toBe(false);
    expect(mayReplace(doc, me)).toBe(true);
    expect(mayReplace(doc, { ...data, value: null })).toBe(false);
    expect(mayReplace(undefined, data)).toBe(true);
  });
});

describe("sign-off maths", () => {
  const base: ReconInput = {
    invoices: [{ currency: "USD", amount: 100, lcy: 375 }, { currency: "SAR", amount: 625, lcy: 625 }],
    invoicesKnown: true, gl: [{ account: "1200", debit: 1000, credit: 0 }, { account: "9999", debit: 50, credit: 0 }],
    glKnown: true, control: ["1200"], companyCurrency: "SAR", glByCurrency: {}, accepted: null,
  };

  it("matches when the open invoices equal the control accounts, and ignores other accounts", () => {
    const r = reconcile(base);
    expect(r.total).toMatchObject({ ar: 1000, gl: 1000, difference: 0, matched: true });
    expect(r.can_sign).toBe(true);
  });

  it("blocks on a difference until it is accepted with a reason that names the same amount", () => {
    const off = { ...base, gl: [{ account: "1200", debit: 990, credit: 0 }] };
    const r = reconcile(off);
    expect(r.gap).toBe(10);
    expect(r.can_sign).toBe(false);
    const short = reconcile({ ...off, accepted: { reason: "ok", by: "u", at: "x", difference: 10 } });
    expect(short.can_sign).toBe(false);
    const wrong = reconcile({ ...off, accepted: { reason: "Rounding in old system", by: "u", at: "x", difference: 5 } });
    expect(wrong.can_sign).toBe(false);
    expect(reconcile({ ...off, accepted: { reason: "Rounding in old system", by: "u", at: "x", difference: 10 } }).can_sign).toBe(true);
  });

  it("is exact in decimals", () => {
    const r = reconcile({ ...base, invoices: [{ currency: "SAR", amount: 0.1, lcy: 0.1 }, { currency: "SAR", amount: 0.2, lcy: 0.2 }], gl: [{ account: "1200", debit: 0.3, credit: 0 }] });
    expect(r.total.matched).toBe(true);
  });

  it("nets credits against debits and works per currency only where the GL figure was typed", () => {
    const r = reconcile({ ...base, gl: [{ account: "1200", debit: 1200, credit: 200 }], glByCurrency: { USD: 90 } });
    expect(r.total.matched).toBe(true);
    expect(r.lines.find((l) => l.currency === "USD")).toMatchObject({ state: "differs", difference: 10 });
    expect(r.lines.find((l) => l.currency === "SAR")).toMatchObject({ state: "no_gl" });
    expect(r.can_sign).toBe(false);
  });

  it("says what is missing: profiles, a check, the ledger", () => {
    expect(reconcile({ ...base, control: [] }).why_not).toMatch(/posting profiles/);
    expect(reconcile({ ...base, invoicesKnown: false }).why_not).toMatch(/open invoices/);
    expect(reconcile({ ...base, glKnown: false }).why_not).toMatch(/ledger/);
  });
});

describe("posting profiles proposal", () => {
  const chart = [{ number: "1200", name: "Trade receivables", type: "Balance" }, { number: "4000", name: "Sales", type: "Revenue" }, { number: "1210", name: "Due from related parties", type: null }];
  const groups = [{ code: "LOC", name: "Local" }, { code: "REL", name: "Related" }, { code: "EXP", name: "Export" }];

  it("shows the AI balance sheet accounts that sound like receivables first, never income accounts", () => {
    const c = candidates(chart);
    expect(c.map((a) => a.number)).not.toContain("4000");
    expect(c[0].number).toBe("1200");
  });

  it("drops an account that is not in the chart and a group that does not exist, and lists the groups left without one", () => {
    const r = toProfiles({ profiles: [{ group: "LOC", account: "1200", why: "Trade receivables" }, { group: "REL", account: "7777", why: "x" }, { group: "ZZZ", account: "1210", why: "x" }] }, "group", groups, chart);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].row.SummaryMainAccountIdDisplayValue).toBe("1200");
    expect(r.missing).toEqual(expect.arrayContaining(["REL", "EXP"]));
  });

  it("gives one line for 'one for all'", () => {
    const r = toProfiles({ profiles: [{ group: "*", account: "1200", why: "Trade" }] }, "one", groups, chart);
    expect(r.rows).toHaveLength(1);
    expect(r.missing).toEqual([]);
  });
});

describe("the generic entity step", () => {
  const e = AR.steps.find((s) => s.id === "mop") as Extract<StepDef, { kind: "entity" }>;
  const fields = fieldsOf(e, null);

  it("maps a column named like a field or its label without asking the AI", () => {
    const rules = exactMapping(fields, ["Name", "Description", "Other"]);
    expect(rules.map((r) => r.field)).toEqual(["Name", "Description"]);
    expect(mergeRules([{ field: "Description", source: "X", rule: "as_is" }], rules).filter((r) => r.field === "Description")).toHaveLength(1);
  });

  it("checks required, length and duplicate keys, and leaves bad rows out of the ready count", () => {
    const rules = exactMapping(fields, ["Name", "Description"]);
    const rows = [{ Name: "CASH", Description: "Cash" }, { Name: "CASH", Description: "Again" }, { Name: "", Description: "None" }, { Name: "LONG", Description: "D".repeat(70) }];
    const r = mapAndCheck(fields, rules, rows);
    expect(r.ready).toBe(1);
    expect(r.problems).toBe(3);
    expect(r.bad.size).toBe(3);
  });

  it("takes the field list of the new system once it has been read", () => {
    const read = fieldsOf(e, [{ name: "Name", label: "Method", type: "String", key: true, required: true, max: 10 }, { name: "Extra", label: "Extra", type: "String", key: false, required: false, max: 5 }] as never);
    expect(read.map((f) => f.name)).toEqual(["Name", "Extra"]);
  });
});
