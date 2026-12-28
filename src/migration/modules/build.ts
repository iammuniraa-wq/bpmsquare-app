import type { CompanyFacts, Probe, TargetFacts } from "../contract";
import type { ModuleId } from "./types";

// The build order of D365, bottom up: the core is loaded first, and each level waits for the one below. Pure: facts in, rows and locks out.
// Only AR is a built module; every other level shows what D365 already has (read-only checks) or says "Not built yet".

export const LEVEL_IDS = ["L1", "L2", "L3", "L4", "L5"] as const;
export type LevelId = (typeof LEVEL_IDS)[number];
export type CheckState = "ok" | "missing" | "decide" | "creates" | "unread";
export type CheckRow = { id: string; label: string; state: CheckState; detail: string | null };

export type LevelDef = { id: LevelId; label: string; note: string; modules: ModuleId[]; probes: (Probe & { label: string })[] };

// UNVERIFIED: the collection names of every probe (the part after /data/). A probe that D365 does not know reads as "could not be read", never as missing.
export const LEVELS: readonly LevelDef[] = [
  { id: "L1", label: "Foundation", note: "Company, currency, ledger, calendar, dimension format. Loaded first.", modules: [], probes: [] },
  {
    id: "L2", label: "General ledger", note: "Chart of accounts, dimensions, journals.", modules: ["gl"], probes: [
      { id: "coa", label: "Chart of accounts", set: "MainAccounts", company: false },
      { id: "dim", label: "Financial dimension values", set: "FinancialDimensionValues", company: false },
      { id: "jrn", label: "Journal names", set: "JournalNames", company: true },
    ],
  },
  {
    id: "L3", label: "Tax", note: "Sales tax codes and groups, products and warehouses, people.", modules: ["inv", "hr"], probes: [
      { id: "taxc", label: "Sales tax codes", set: "TaxCodes", company: true },
      { id: "taxg", label: "Sales tax groups", set: "TaxGroups", company: true },
      { id: "itg", label: "Item sales tax groups", set: "TaxItemGroupHeadings", company: true },
    ],
  },
  { id: "L4", label: "Sub-ledgers", note: "Accounts receivable, accounts payable, fixed assets, cash and bank.", modules: ["ar", "ap", "fa", "cash"], probes: [] },
  { id: "L5", label: "Projects and budgeting", note: "Projects, contracts, approvals and budgets.", modules: ["pma", "budget", "wf"], probes: [] },
];
export const LEVEL_BY_ID = Object.fromEntries(LEVELS.map((l) => [l.id, l])) as Record<LevelId, LevelDef>;
export const allProbes = (): Probe[] => LEVELS.flatMap((l) => l.probes.map(({ id, set, company }) => ({ id, set, company })));

// ---- the prerequisites --------------------------------------------------------------------------------------------------------------------

export type PrereqInput = {
  /** The project names a connected new system. */
  connected: boolean;
  /** Why it is not (shown as the detail of the first row). */
  connectionNote: string | null;
  /** The new companies the work goes to: code, expected currency, whether the cockpit makes the company when it is missing. */
  companies: { code: string; name: string; currency: string | null; created: boolean }[];
  facts: TargetFacts | null;
  /** Number sequences the module needs. */
  sequences: string[];
  /** The order the client's requirements name for the financial dimensions, as typed. */
  dimensionOrder: string | null;
};

const row = (id: string, label: string, state: CheckState, detail: string | null = null): CheckRow => ({ id, label, state, detail });
const splitOrder = (text: string): string[] => text.split(/[-/|,;>]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
const worst = (states: CheckState[]): CheckState => (["missing", "decide", "unread", "creates", "ok"] as CheckState[]).find((s) => states.includes(s)) ?? "ok";
const names = (list: string[]): string => list.join(", ");

/** One row per prerequisite; for a check that is per company, the row says which companies fail. Never blocks on "decide" (a choice), only on "missing". */
export function prereqRows(i: PrereqInput): CheckRow[] {
  if (!i.connected) return [row("connection", "Connection to D365", "missing", i.connectionNote ?? "The new system is not connected")];
  const rows: CheckRow[] = [row("connection", "Connection to D365", "ok", "Connected")];
  if (!i.facts) return [...rows, row("read", "Reading D365", "unread", i.connectionNote ?? "D365 could not be read just now. Check again.")];
  const f = i.facts;
  const per = (code: string): CompanyFacts | undefined => f.companies[code.toUpperCase()] ?? f.companies[code];

  const co = i.companies.map((c) => ({ c, f: per(c.code) }));
  rows.push(row(
    "company", "Company exists", worst(co.map(({ c, f: x }) => (x?.exists ? "ok" : c.created ? "creates" : "missing"))),
    co.filter(({ f: x }) => !x?.exists).map(({ c }) => `${c.code}${c.created ? " (made when the data loads)" : ""}`).join(", ") || names(i.companies.map((c) => c.code)),
  ));

  const cur = co.filter(({ f: x }) => x?.exists);
  const wrong = cur.filter(({ c, f: x }) => c.currency && x?.currency && c.currency.toUpperCase() !== x.currency.toUpperCase());
  const noCur = cur.filter(({ f: x }) => !x?.currency);
  rows.push(row(
    "currency", "Currency and country",
    !cur.length ? "unread" : wrong.length ? "decide" : noCur.length ? "unread" : "ok",
    !cur.length ? "Needs the company first" : wrong.length ? wrong.map(({ c, f: x }) => `${c.code}: D365 has ${x?.currency}, the plan says ${c.currency}`).join("; ") : cur.map(({ c, f: x }) => `${c.code} ${x?.currency ?? "?"}${x?.country ? ` · ${x.country}` : ""}`).join(", "),
  ));

  const led = cur.map(({ c, f: x }) => ({ c, st: !x?.chart ? "missing" : x.calendar === false ? "missing" : x.calendar === null ? "unread" : "ok" } as { c: { code: string }; st: CheckState }));
  rows.push(row(
    "ledger", "Ledger and fiscal calendar", !cur.length ? "unread" : worst(led.map((x) => x.st)),
    !cur.length ? "Needs the company first" : led.filter((x) => x.st !== "ok").map((x) => `${x.c.code}: ${x.st === "missing" ? "no ledger or calendar" : "not readable"}`).join("; ") || null,
  ));

  const dims = f.dimensions;
  if (!dims || (!dims.ledger && !dims.fallback)) {
    rows.push(row("dimensions", "Dimension format active", dims ? "missing" : "unread", dims ? "No active format for integrating applications" : "Not readable here"));
  } else {
    const have = (dims.fallback ?? dims.ledger ?? []).map((x) => x.toLowerCase());
    const want = i.dimensionOrder ? splitOrder(i.dimensionOrder) : [];
    const same = !want.length || (want.length === have.length && want.every((w, k) => w === have[k]));
    rows.push(row("dimensions", "Dimension format active", same ? "ok" : "decide", same ? (want.length ? "Same order as the requirements" : "Active") : `D365: ${(dims.fallback ?? dims.ledger ?? []).join("-")}. Requirements: ${want.join("-")}`));
  }

  if (i.sequences.length) {
    const seqs = cur.map(({ c, f: x }) => ({ c, have: x?.sequences ?? null }));
    const lack = seqs.flatMap(({ c, have }) => (have === null ? [] : i.sequences.filter((n) => !have.some((h) => h.toLowerCase().includes(n.toLowerCase()))).map((n) => `${c.code}: ${n}`)));
    rows.push(row("sequences", "Number sequences", !cur.length ? "unread" : lack.length ? "missing" : seqs.some((x) => x.have === null) ? "unread" : "ok", !cur.length ? "Needs the company first" : lack.join("; ") || null));
  }
  return rows;
}

/** Why the prerequisites stop a push, or null. A choice ("decide") and a thing the cockpit makes ("creates") do not stop it. */
export function prereqBlock(rows: readonly CheckRow[] | null): string | null {
  if (!rows) return "Check the prerequisites first";
  const bad = rows.filter((r) => r.state === "missing");
  return bad.length ? `Missing in D365: ${bad.map((r) => r.label.toLowerCase()).join(", ")}` : null;
}

// ---- the levels ---------------------------------------------------------------------------------------------------------------------------

/** One row per probe of a level: the answer of every target company, folded into one. */
export function levelRows(level: LevelDef, facts: TargetFacts | null, codes: string[]): CheckRow[] {
  return level.probes.map((p): CheckRow => {
    if (!facts) return row(p.id, p.label, "unread", "Not read yet");
    const results = (p.company ? codes : [codes[0] ?? ""]).map((code) => ({ code, v: (facts.companies[code.toUpperCase()] ?? facts.companies[code])?.probes[p.id] ?? null }));
    if (results.some((r) => r.v === null)) return row(p.id, p.label, "unread", "Could not be read");
    const lacking = results.filter((r) => r.v === 0);
    return lacking.length ? row(p.id, p.label, "missing", p.company ? `Missing in ${lacking.map((r) => r.code).join(", ")}` : "None in D365") : row(p.id, p.label, "ok", "In D365");
  });
}

export type LevelStatus = "done" | "open" | "unread" | "not_built";
export function levelStatus(level: LevelDef, rows: readonly CheckRow[], o: { marked: boolean; built: boolean; prereqsOk: boolean }): LevelStatus {
  if (level.id === "L1") return o.prereqsOk ? "done" : "open";
  if (o.marked) return "done";
  if (rows.length) return rows.every((r) => r.state === "ok") ? "done" : rows.some((r) => r.state === "unread") && !rows.some((r) => r.state === "missing") ? "unread" : "open";
  return o.built ? "open" : "not_built";
}

/**
 * The reason a level may not be pushed yet: the nearest level below it that is not done. A level with nothing built, or with no probe at all,
 * counts as done only when the user marked it.
 */
export function lockReason(order: readonly { id: LevelId; label: string; done: boolean }[], id: LevelId): string | null {
  const at = order.findIndex((l) => l.id === id);
  const below = order.slice(0, Math.max(at, 0)).find((l) => !l.done);
  return below ? `Finish ${below.label} first` : null;
}
