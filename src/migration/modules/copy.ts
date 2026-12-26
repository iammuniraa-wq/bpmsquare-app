import type { CopyTarget, ModelField, TargetType } from "../contract";
import type { EntityDef, Scope } from "./types";

// Copying or splitting a company, as pure rules. Where D365 keeps a record decides what a copy does with it: a shared record is already visible
// to the new company, so it is left in place; a record of one company is copied, as it is or with changes.

export type Move = "shared" | "as_is" | "change";
export const MOVE_LABEL: Record<Move, string> = { shared: "Shared, left in place", as_is: "Copy as it is", change: "Copy and change" };
export const MAX_TARGETS = 6;
const FO_CODE_MAX = 4;

/** D365 keeps an entity without a company column once for everybody; the definition's own hint is used where D365 was not read. */
export function isShared(d365: { company: boolean | null } | null, hint: boolean | undefined): boolean {
  if (d365 && d365.company !== null) return !d365.company;
  return !!hint;
}

/**
 * Where D365 keeps an item: the definition's own `scope` when it was read from a live system; else what the field list says (dataAreaId present = per company;
 * a LegalEntityId or Company key = per company through that field; neither = shared); else the older hint.
 */
/**
 * Whether D365 keeps this list per company, from the metadata read. The stored field list never holds dataAreaId (it is a
 * system field and is dropped), so it cannot answer this: asking it said "shared" for every list, and a shared list is never
 * copied into a new company.
 */
export function hasCompanyOf(row: { model?: readonly ModelField[] | null; extra?: { shared?: boolean | null } } | null | undefined): boolean | null {
  const shared = row?.extra?.shared;
  if (shared === true) return false;
  if (shared === false) return true;
  return row?.model?.some((f) => f.name.toLowerCase() === "dataareaid") ? true : null;
}

export function scopeOf(entity: Pick<EntityDef, "scope" | "verified" | "shared">, model: readonly ModelField[] | null, hasDataAreaId: boolean | null): Scope {
  if (entity.scope && entity.verified) return entity.scope;
  if (hasDataAreaId === true) return "co";
  const key = model?.filter((f) => f.key).find((f) => /^(legalentityid|company)$/i.test(f.name));
  if (key) return { companyField: key.name };
  if (hasDataAreaId === false) return "shared";
  return entity.scope ?? (entity.shared ? "shared" : "co");
}

export function targetProblem(targets: readonly CopyTarget[], system: TargetType, sourceCode: string | null): string | null {
  if (!targets.length) return "Name at least one new company.";
  if (targets.length > MAX_TARGETS) return `A copy has at most ${MAX_TARGETS} new companies.`;
  const seen = new Set<string>();
  for (const t of targets) {
    const code = t.code.trim().toUpperCase();
    if (!code) return "Give every new company a code.";
    if (system === "fo" && code.length > FO_CODE_MAX) return `${code}: a company code in Finance & Operations has at most ${FO_CODE_MAX} characters.`;
    if (sourceCode && code === sourceCode.trim().toUpperCase()) return `${code} is the company being copied. Use another code.`;
    if (seen.has(code)) return `${code} is used twice.`;
    seen.add(code);
    if (!t.name.trim()) return `${code}: give the company a name.`;
    if (!/^[A-Za-z]{3}$/.test(t.currency.trim())) return `${code}: enter the currency as three letters, for example SAR.`;
  }
  return null;
}

export const cleanTargets = (targets: readonly CopyTarget[]): CopyTarget[] => targets.map((t) => ({ code: t.code.trim().toUpperCase(), name: t.name.trim(), currency: t.currency.trim().toUpperCase() }));

export type SortInput = { id: string; label: string; shared: boolean; used: boolean };
export type SortRow = { id: string; label: string; move: Move; why: string | null; skip?: true };

/** The first sorting: shared things stay, what the new companies do not use is not copied, the rest is copied as it is. A person may change any line. */
export function sortItems(items: readonly SortInput[], chosen: Record<string, Move | "skip">): SortRow[] {
  return items.map((i) => {
    if (i.shared) return { id: i.id, label: i.label, move: "shared" as const, why: "D365 keeps this once for every company" };
    const c = chosen[i.id];
    if (c === "skip") return { id: i.id, label: i.label, move: "as_is" as const, why: "Not copied, you chose this", skip: true as const };
    if (!i.used && c === undefined) return { id: i.id, label: i.label, move: "as_is" as const, why: "Not used by the old company", skip: true as const };
    return { id: i.id, label: i.label, move: c ?? "as_is", why: null };
  });
}

export type Change = { item: string; field: string; to: string };
export type Changes = Record<string, Change[]>;

/** The second company starts as the first: every change typed for the first is offered to the others until they have their own for that field. */
export function startAs(changes: Changes, first: string, others: readonly string[]): Changes {
  const out: Changes = { ...changes };
  for (const code of others) {
    const own = new Set((changes[code] ?? []).map((c) => `${c.item}|${c.field}`));
    out[code] = [...(changes[code] ?? []), ...(changes[first] ?? []).filter((c) => !own.has(`${c.item}|${c.field}`))];
  }
  return out;
}

/** What to tell a person before an edit is saved to a shared item: it changes the item for every company that uses it. */
export function sharedWarning(label: string, shared: boolean, companies: readonly string[]): string | null {
  if (!shared) return null;
  return `${label} is shared. A change here changes it for ${companies.length > 1 ? `every company, including ${companies.join(", ")}` : "every company"}.`;
}

/** Companies in the order they are pushed: the first named first. A copy goes company by company, and inside a company bottom-up (levels). */
export const pushCompanies = (targets: readonly CopyTarget[], fallback: readonly string[]): string[] => (targets.length ? targets.map((t) => t.code) : [...fallback]);
