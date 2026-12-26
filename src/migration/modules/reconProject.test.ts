import { describe, expect, it } from "vitest";
import { reconcileProjects, type ProjectReconInput } from "./reconProject";

const line = (account: string, amount: number, kind = "WIP cost") => ({ account, kind, amount });
const gl = (account: string, debit: number, credit = 0) => ({ account, debit, credit });
const input = (over: Partial<ProjectReconInput> = {}): ProjectReconInput => ({ lines: [], linesKnown: true, gl: [], glKnown: true, posting: [], accepted: null, ...over });

describe("project balances against the ledger", () => {
  it("matches account by account and in total, and ignores other ledger accounts", () => {
    const r = reconcileProjects(input({ lines: [line("1300", 100.1), line("1300 ", 200.2), line("1310", -50, "Invoiced on account")], gl: [gl("1300", 300.3), gl("1310", 0, 50), gl("9999", 1000)] }));
    expect(r.rows.map((x) => [x.account, x.state])).toEqual([["1300", "matched"], ["1310", "matched"]]);
    expect(r.total).toEqual({ projects: 250.3, gl: 250.3, difference: 0, matched: true });
    expect(r.can_sign).toBe(true);
  });

  it("nets credit amounts against debit amounts on the same account", () => {
    const r = reconcileProjects(input({ lines: [line("1300", 500), line("1300", -120, "Accrued revenue")], gl: [gl("1300", 500, 120)] }));
    expect(r.rows[0]).toMatchObject({ projects: 380, gl: 380, state: "matched" });
  });

  it("blocks a difference until it is accepted with the same amount and a reason", () => {
    const base = input({ lines: [line("1300", 100), line("1310", 100)], gl: [gl("1300", 90), gl("1310", 120)] });
    const r = reconcileProjects(base);
    expect(r.gap).toBe(30);
    expect(r.can_sign).toBe(false);
    expect(r.why_not).toContain("fixed, or accepted");
    const accept = (reason: string, difference: number) => reconcileProjects({ ...base, accepted: { reason, by: "u", at: "2026-12-26", difference } });
    expect(accept("rounding in the old system", 20).can_sign).toBe(false);
    expect(accept("short", 30).can_sign).toBe(false);
    expect(accept("rounding in the old system", 30).can_sign).toBe(true);
  });

  it("says what is missing first", () => {
    expect(reconcileProjects(input({ linesKnown: false, glKnown: false })).why_not).toBe("Check the opening balances of projects first.");
    expect(reconcileProjects(input({ lines: [line("1300", 1)], glKnown: false })).why_not).toBe("Load the ledger balances first.");
  });

  it("warns about an account outside the posting set-up, without blocking", () => {
    const r = reconcileProjects(input({ lines: [line("1300", 1)], gl: [gl("1300", 1)], posting: ["1400"] }));
    expect(r.warnings).toEqual(["Account 1300 is not in the project posting set-up."]);
    expect(r.can_sign).toBe(true);
    expect(reconcileProjects(input({ lines: [line("1300", 1)], gl: [gl("1300", 1)] })).warnings).toEqual([]);
  });
});
