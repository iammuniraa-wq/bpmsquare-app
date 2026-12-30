import { describe, expect, it } from "vitest";
import * as T from "./cardText";
import { LIMITS } from "./cardText";
import { MODULES } from "./defs";

const words: T.Words[] = [
  T.setupText.sql(), T.setupText.connect(), T.setupText.companies(), T.setupText.source(), T.setupText.read("SRC", ["NEW1", "NEW2"], 400, 7), T.setupText.day(),
  T.rereadText.card("Finance requirements of the client.pdf"),
  T.sameText.all(12, "SRC"), T.sameText.one("Terms of payment", "SRC"), T.confirmText.all(9),
  T.disagreeText.question("Postings in foreign currencies?", ["Document: Yes", "SRC: No"]), T.disagreeText.item("Customers", ["file", "doc"]),
  T.decideText.asked("Bring ledger history, or only the balances?"), T.decideText.per("Fill the empty fields?", "NEW1"),
  T.gapText.item("Customer groups"), T.splitText.item("Customers"),
  T.fixText.long(1, "Description", 60), T.fixText.long(7, "Description", 60), T.fixText.empty(3, "Customers", "Group"), T.fixText.duplicate(2, "Terms"), T.fixText.type(2, "Amount", "number"),
  T.fixText.per_company("Series", "NEW1"), T.fixText.per_company_empty("Number sequence code", "NEW1"), T.fixText.account(84, "Posting profile accounts", "Main account"), T.fixText.ref(4, "Journal names", "Number sequences"), T.fixText.waits("Vendors", "Fixed assets"),
  T.differsText.item("NEW1", 3, "Customer groups"), T.sharedText.all(5), T.handText.list(4),
  T.contextText.same("NEW1"), T.contextText.differs("SRC", "NEW1"), T.contextText.unknown("NEW1", "It could not be read: D365 does not give the list of users."),
  T.flowText.next("NEW1", "NEW2"), T.flowText.signoff(2), T.flowText.signoff(0), T.flowText.done(),
  ...(["missing_ref", "sequence", "rights", "closed", "not_writable", "unknown"] as const).map((k) => T.refusalText(k, { label: "Journal names", n: 3, company: "NEW1", source: "SRC", ref: "Number sequences", line: "No." })),
];

describe("card text", () => {
  it("stays inside the limits", () => {
    for (const w of words) {
      expect(w.title.length, w.title).toBeLessThanOrEqual(LIMITS.title);
      expect(w.why.length, w.why).toBeLessThanOrEqual(LIMITS.why);
    }
  });
  it("fits long text and keeps a question mark", () => {
    const q = T.fit(`${"word ".repeat(40)}?`, 90);
    expect(q.length).toBeLessThanOrEqual(90);
    expect(q.endsWith("?")).toBe(true);
    expect(T.label("x".repeat(80)).length).toBeLessThanOrEqual(LIMITS.label);
    expect(T.sub("x".repeat(80)).length).toBeLessThanOrEqual(LIMITS.sub);
  });
  it("names no company in a template", () => {
    const src = Object.values(T).map((v) => (typeof v === "function" ? v.toString() : JSON.stringify(v))).join("\n");
    for (const name of ["PCBS", "PCBC", "PCBT", "Vikas", "BIM", "KAMCO"]) expect(src).not.toContain(name);
  });
  it("keeps every question title and option label inside the limits", () => {
    for (const m of MODULES.filter((x) => x.available)) for (const q of m.questions) {
      expect((q.title ?? q.label).length, q.key).toBeLessThanOrEqual(LIMITS.title);
      for (const o of q.options) expect(o.length, `${q.key}:${o}`).toBeLessThanOrEqual(LIMITS.label);
      for (const s of Object.values(q.subs ?? {})) expect(s.length, q.key).toBeLessThanOrEqual(LIMITS.sub);
    }
  });
});
