import { describe, expect, it } from "vitest";
import { MODULES, MODULE_BY_ID } from "./defs";
import { coverageProblems, coverageRows, loadGroups, notDoneHere } from "./coverage";
import type { Context } from "./engine";
import { COVERAGE_STATES, type Answer, type StepRow } from "./types";
import { blankStep } from "./store";

const AR = MODULE_BY_ID.ar;
const user = (key: string, value: string | null): [string, Answer] => [key, { key, value, source: { kind: "user" } }];
const ctx = (answers: [string, Answer][] = [], steps: [string, StepRow][] = []): Context => ({ answers: new Map(answers), steps: new Map(steps), objects: new Map(), cutover: "2026-12-31" });

describe("AR coverage of D365", () => {
  it("has no gap: every item points at something real and every loading step belongs to an item", () => {
    expect(coverageProblems(AR)).toEqual([]);
  });

  it("holds every item of the PCBS read, each with one of the seven states", () => {
    const labels = AR.coverage.map((c) => c.label);
    for (const wanted of [
      "Accounts receivable parameters", "Accounts receivable workflows", "Customer groups", "Customer posting profiles", "Customer reason codes", "Customer write-off reason codes",
      "Electronic document property types", "Trade agreement journals", "Sales agreement classifications", "Invoice origin codes", "Billing classifications", "Billing codes",
      "Billing code custom fields", "Set up calculation for invoice issue due date", "Form notes", "Form setup", "Form sorting", "Auto charges", "Charges code", "Customer charge groups",
      "Delivery charges groups", "Item charge groups", "Period charge rule", "Methods of payment", "Payment days", "Terms of payment", "Payment schedules", "Cash discounts", "Payment fee",
      "Payment services", "Payment ID", "Payment format code sets", "Payment calendar", "Payment calendar configuration", "Netting agreements", "Netting rules", "Blocking rules",
      "Rank payment terms", "Credit management reasons", "Credit management groups", "Account statuses", "Rank settlement discounts", "Scoring groups", "Risk classification",
      "Automatic credit limits", "Insurance types", "Coverage types", "Process automations", "Retention terms", "Customers", "Customer bank accounts", "Open invoices and advances",
      "Retentions held", "Interest codes", "Collection letter sequence", "Customer pools", "Collections agents", "Aging period definitions",
    ]) expect(labels, wanted).toContain(wanted);
    for (const c of AR.coverage) expect(COVERAGE_STATES).toContain(c.state);
    expect(AR.coverage.filter((c) => c.state === "dailyWork")).toHaveLength(1);
    expect(AR.questions.map((q) => q.key)).toEqual(expect.arrayContaining(["zatca", "billing", "instalments", "cashdisc", "netting", "collections"]));
  });

  it("shows only Load and If-yes items, grouped by menu path, and an answer of No switches an item off", () => {
    const rows = coverageRows(AR, ctx([user("charges", "No"), user("netting", "Yes")]));
    const groups = loadGroups(rows);
    expect(groups.flatMap((g) => g.rows).every((r) => r.shown === "load" || r.shown === "off")).toBe(true);
    const charge = rows.find((r) => r.item.id === "cchg");
    expect(charge?.shown).toBe("off");
    expect(rows.find((r) => r.item.id === "nag")?.shown).toBe("manual");
    expect(rows.find((r) => r.item.id === "pfee")?.shown).toBe("notUsed");
    expect(groups.map((g) => g.path)).toContain("Accounts receivable > Setup > Payments setup");
  });

  it("counts what is not done here, and a manual item is ticked from its checklist", () => {
    const plain = notDoneHere(coverageRows(AR, ctx()));
    expect(plain.manual).toBe(10);
    expect(plain.otherModule).toBe(2);
    expect(plain.notUsed).toBeGreaterThan(10);
    const hand: StepRow = { ...blankStep("hand"), extra: { ticks: { fnotes: { by: null, at: "2026-12-20" } } } };
    const rows = coverageRows(AR, ctx([], [["hand", hand]]));
    expect(rows.find((r) => r.item.id === "fnotes")?.ticked).toBe(true);
    expect(rows.find((r) => r.item.id === "fsort")?.ticked).toBe(false);
  });

  it("a planned module has nothing to cover", () => {
    for (const m of MODULES.filter((x) => !x.available)) expect(m.coverage).toEqual([]);
  });
});
