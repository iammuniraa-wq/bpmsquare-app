import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { MOVEMENT_TYPES } from "@/lib/logistics/movementTypes";
import { ACCOUNT_ROLES } from "./roles";
import { GCC_TEMPLATE, templateFor } from "./templates/gcc";
import { DEFAULT_RULES, NO_VALUE_MOVEMENTS, STOCK_RULES } from "./post/defaultRules";
import { linesFor, type Amount } from "./post/engine";
import { pickRule, type PostingRule } from "./post/rules";
import { RULE_VOCABULARY } from "./ruleInput";
import { cleanJournalLines, journalTotals } from "./journals";
import { FIN_TIPS } from "./tips";
import { roundTo } from "./money";
import { setupPayload } from "./setupServer";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const roles = Object.fromEntries(ACCOUNT_ROLES.map((r) => [r, `acc-${r}`]));
const rules: PostingRule[] = DEFAULT_RULES.map((r, i) => ({ id: `r${i}`, event: r.event, amount_key: r.amount_key, side: r.side, role: r.role, account_id: null, match: r.match ?? {}, seq: r.seq ?? 0, active: true }));
const set = { rules, roles };
const bal = (out: ReturnType<typeof linesFor>) => {
  if ("error" in out) throw new Error(out.error);
  const dr = roundTo(out.lines.reduce((s, l) => s + l.debit, 0), 2);
  const cr = roundTo(out.lines.reduce((s, l) => s + l.credit, 0), 2);
  return { dr, cr, lines: out.lines };
};

describe("chart of accounts template", () => {
  it("carries every account role exactly once", () => {
    const withRole = GCC_TEMPLATE.filter((r) => r.role).map((r) => r.role);
    expect(withRole.sort()).toEqual([...ACCOUNT_ROLES].sort());
  });
  it("has unique codes", () => {
    const codes = GCC_TEMPLATE.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
  });
  it("keeps every role account active, except the VAT ones where there is no VAT", () => {
    const vat = ["vat_input", "vat_output", "vat_payable"];
    for (const c of ["SA", "AE", "KW", "QA", "BH", "OM", "other"] as const) {
      const noVat = c === "KW" || c === "QA";
      for (const r of templateFor(c, noVat)) if (r.role) expect(r.active, `${c} ${r.code}`).toBe(!(noVat && vat.includes(r.role)));
    }
  });
});

describe("default posting rules", () => {
  it("use only the amount keys of their event", () => {
    for (const r of DEFAULT_RULES) expect(RULE_VOCABULARY[r.event], r.event).toContain(r.amount_key);
  });
  const fixtures: [string, Amount[]][] = [
    ["invoice.issue", [{ key: "receivable", value: 1150 }, { key: "taxable", value: 1000 }, { key: "vat", value: 150 }]],
    ["invoice.issue.advance", [{ key: "receivable", value: 115 }, { key: "taxable", value: 100 }, { key: "vat", value: 15 }]],
    ["invoice.issue.progress", [{ key: "receivable", value: 805 }, { key: "retention", value: 100 }, { key: "advance_recovered", value: 100 }, { key: "work_value", value: 870 }, { key: "vat", value: 135 }]],
    ["invoice.issue.retention", [{ key: "receivable", value: 100 }, { key: "released", value: 100 }]],
    ["credit_note.issue", [{ key: "taxable", value: 200 }, { key: "vat", value: 30 }, { key: "receivable", value: 230 }]],
    ["payment.in", [{ key: "banked", value: 990, accountId: "bank-1", side: "debit" }, { key: "charges", value: 10 }, { key: "received", value: 1000 }]],
    ["payment.out", [{ key: "paid", value: 500 }, { key: "charges", value: 5 }, { key: "banked", value: 505, accountId: "bank-1", side: "credit" }]],
    ["bill.post", [{ key: "received_cost", value: 800 }, { key: "price_variance", value: 20 }, { key: "expense", value: 80 }, { key: "vat", value: 135 }, { key: "payable", value: 1035 }]],
    ["bill.post", [{ key: "expense", value: 1000 }, { key: "rc_vat_input", value: 150 }, { key: "rc_vat_output", value: 150 }, { key: "payable", value: 1000 }]],
    ["bill.credit", [{ key: "expense", value: 100 }, { key: "vat", value: 15 }, { key: "payable", value: 115 }]],
    ["vat.settlement", [{ key: "output", value: 1500 }, { key: "input", value: 900 }, { key: "net", value: 600 }]],
  ];
  for (const [event, amounts] of fixtures) {
    it(`balance for ${event}`, () => {
      const { dr, cr } = bal(linesFor(event, amounts, set, 2));
      expect(dr).toBe(cr);
    });
  }
  it("balance for every valued stock movement", () => {
    for (const type of Object.keys(STOCK_RULES)) {
      const facts = { movement_type: type };
      const { dr, cr, lines } = bal(linesFor("stock.post", [{ key: "value_debit", value: 42.5, facts }, { key: "value_credit", value: 42.5, facts }], set, 2));
      expect(dr, type).toBe(cr);
      expect(lines[0].account_id, type).toBe(roles[STOCK_RULES[type][0]]);
    }
  });
  it("cover every Logistics movement type, valued or not", () => {
    const valued = Object.entries(MOVEMENT_TYPES).filter(([, m]) => m.valued).map(([k]) => k);
    const unvalued = Object.entries(MOVEMENT_TYPES).filter(([, m]) => !m.valued).map(([k]) => k);
    expect(Object.keys(STOCK_RULES).sort()).toEqual(valued.sort());
    expect([...NO_VALUE_MOVEMENTS].sort()).toEqual(unvalued.sort());
  });
});

describe("posting engine", () => {
  it("sends a rounding difference up to 0.05 to the rounding account", () => {
    const { dr, cr, lines } = bal(linesFor("invoice.issue", [{ key: "receivable", value: 100.03 }, { key: "taxable", value: 100 }], set, 2));
    expect(dr).toBe(cr);
    expect(lines.at(-1)!.account_id).toBe(roles.rounding);
  });
  it("refuses a larger difference", () => {
    expect(linesFor("invoice.issue", [{ key: "receivable", value: 101 }, { key: "taxable", value: 100 }], set, 2)).toEqual({ error: "The entry is out by 1" });
  });
  it("refuses an amount no rule covers", () => {
    expect("error" in linesFor("invoice.issue", [{ key: "nonsense", value: 1 }], set, 2)).toBe(true);
  });
  it("turns a negative amount to the other side", () => {
    const { lines } = bal(linesFor("invoice.issue", [{ key: "receivable", value: -50 }, { key: "taxable", value: -50 }], set, 2));
    expect(lines.find((l) => l.account_id === roles.ar)!.credit).toBe(50);
  });
  it("rounds to three decimals for three-decimal currencies", () => {
    const { lines } = bal(linesFor("invoice.issue", [{ key: "receivable", value: 1.2345 }, { key: "taxable", value: 1.2345 }], set, 3));
    expect(lines[0].debit).toBe(1.235);
  });
});

describe("rule picking", () => {
  const base = { event: "invoice.issue", amount_key: "taxable", side: "credit" as const, role: "revenue", account_id: null, active: true };
  const list: PostingRule[] = [
    { ...base, id: "plain", match: {}, seq: 0 },
    { ...base, id: "service", match: { item_type: "service" }, seq: 0 },
    { ...base, id: "service-ent", match: { item_type: "service", entity_id: "e1" }, seq: 0 },
    { ...base, id: "service-b", match: { item_type: "service" }, seq: 5 },
    { ...base, id: "off", match: { item_type: "goods" }, seq: 0, active: false },
  ];
  it("prefers the rule with most matching keys", () => {
    expect(pickRule(list, "invoice.issue", "taxable", { item_type: "service", entity_id: "e1" })!.id).toBe("service-ent");
  });
  it("breaks a tie on the lowest order", () => {
    expect(pickRule(list, "invoice.issue", "taxable", { item_type: "service" })!.id).toBe("service");
  });
  it("skips inactive and non-matching rules", () => {
    expect(pickRule(list, "invoice.issue", "taxable", { item_type: "goods" })!.id).toBe("plain");
    expect(pickRule(list, "invoice.issue", "vat", {})).toBeNull();
  });
});

describe("manual journal lines", () => {
  const A = "0b8f2a6e-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
  it("refuses a line with both a debit and a credit", () => {
    const r = cleanJournalLines([{ account_id: A, debit: 1, credit: 1 }, { account_id: A, credit: 1 }], 2);
    expect(r).toEqual({ ok: false, error: "Line 1: enter a debit or a credit" });
  });
  it("totals and checks the balance in the currency's minor unit", () => {
    expect(journalTotals([{ debit: 10.005, credit: 0 }, { debit: 0, credit: 10.01 }], 2)).toMatchObject({ balanced: true });
    expect(journalTotals([{ debit: 10, credit: 0 }, { debit: 0, credit: 9 }], 2)).toMatchObject({ balanced: false, difference: 1 });
  });
});

describe("finance explanations", () => {
  it("stay within two short sentences", () => {
    for (const [key, text] of Object.entries(FIN_TIPS)) expect(tipTextProblems(text), key).toEqual([]);
  });
});

describe("demo seed", () => {
  const seed = readFileSync(join(process.cwd(), "scripts/seed-finance-demo.sql"), "utf8");
  const block = (name: string) => {
    const m = seed.match(new RegExp(`-- ${name}-BEGIN\\n\\s*v_\\w+ := '([\\s\\S]*?)'::jsonb;\\n\\s*-- ${name}-END`));
    if (!m) throw new Error(`${name} block missing`);
    return JSON.parse(m[1].replaceAll("''", "'"));
  };
  it("sets up the same books as the set-up screen", () => {
    const p = setupPayload({ country: "SA", vat_scheme: "ksa", go_live_date: "2027-01-01", fy_start_month: 1, skip_codes: [], keep_books_here: false }, "SAR", "bpmsquare");
    expect(block("ACCOUNTS")).toEqual(p.p_accounts);
    expect(block("ROLES")).toEqual(p.p_roles);
    expect(block("RULES")).toEqual(p.p_rules);
  });
  it("only ever touches the demo workspace", () => {
    expect(seed).toContain("where is_demo");
    expect(seed).not.toMatch(/slug\s*=/);
  });
});
