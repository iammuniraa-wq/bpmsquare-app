import { minus, same, sum } from "../engine/decimal";
import { MIN_REASON, type Accepted, type GlLine } from "./recon";

// The sign-off of the projects floor: the opening balances of the projects must add up, account by account, to what the ledger holds on the same accounts.
// The control accounts are the ones the checked balances file names, so nothing is typed in. Always in the company currency.

export type ProjectLine = { account: string; kind: string; amount: number };
export type ProjectReconInput = {
  lines: readonly ProjectLine[];
  /** false: no checked file. */
  linesKnown: boolean;
  gl: readonly GlLine[];
  glKnown: boolean;
  /** Accounts the project posting set-up names, when known. Only for the warning. */
  posting: readonly string[];
  accepted: Accepted | null;
};
export type ProjectReconRow = { account: string; projects: number; gl: number; difference: number; state: "matched" | "differs"; inPosting: boolean | null };
export type ProjectRecon = {
  rows: ProjectReconRow[];
  total: { projects: number; gl: number; difference: number; matched: boolean };
  /** The sum of the differences of the accounts that do not agree: what an acceptance names. */
  gap: number;
  can_sign: boolean;
  why_not: string | null;
  warnings: string[];
};

const key = (s: string): string => s.trim().toLowerCase();

export function reconcileProjects(i: ProjectReconInput): ProjectRecon {
  const mine = new Map<string, { account: string; amounts: number[] }>();
  for (const l of i.lines) {
    const k = key(l.account);
    if (!k) continue;
    const at = mine.get(k) ?? { account: l.account.trim(), amounts: [] };
    at.amounts.push(l.amount);
    mine.set(k, at);
  }
  const posting = new Set(i.posting.map(key).filter(Boolean));
  const rows: ProjectReconRow[] = [...mine.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => {
    const projects = sum(v.amounts);
    const gl = sum(i.gl.filter((g) => key(g.account) === k).map((g) => minus(g.debit, g.credit)));
    return { account: v.account, projects, gl, difference: minus(projects, gl), state: same(projects, gl) ? "matched" : "differs", inPosting: posting.size ? posting.has(k) : null };
  });
  const projects = sum(rows.map((r) => r.projects));
  const gl = sum(rows.map((r) => r.gl));
  const gap = sum(rows.filter((r) => r.state === "differs").map((r) => Math.abs(r.difference)));

  let why: string | null = null;
  if (!i.linesKnown) why = "Check the opening balances of projects first.";
  else if (!i.glKnown) why = "Load the ledger balances first.";
  else if (gap > 0) {
    const ok = i.accepted && i.accepted.reason.trim().length >= MIN_REASON && same(i.accepted.difference, gap);
    if (!ok) why = "The difference must be fixed, or accepted with a reason.";
  }
  const warnings = rows.filter((r) => r.inPosting === false).map((r) => `Account ${r.account} is not in the project posting set-up.`);
  return { rows, total: { projects, gl, difference: minus(projects, gl), matched: gap === 0 }, gap, can_sign: why === null, why_not: why, warnings };
}
