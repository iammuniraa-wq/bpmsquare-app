import type { Row } from "./compare";

// Finished projects a person leaves out (section 5.1 of docs/design/migration-no-gaps.md). One that still carries money is never left out. Pure.

export const LEAVE_ITEM = "pma:prj";
/** Where money is named against a project: the opening balances and the open invoices. */
export const MONEY_ITEMS: readonly string[] = ["pma:open", "ar:open"];
const PROJECT_FIELD = /^proj(ect)?_?id$/i;

const text = (v: Row[string] | undefined): string => (v === null || v === undefined ? "" : String(v).trim());

export function projectsNamed(rows: readonly Row[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows) for (const [k, v] of Object.entries(r)) if (PROJECT_FIELD.test(k) && text(v)) out.add(text(v).toLowerCase());
  return out;
}

export const fieldIn = (r: Row, field: string, values: readonly string[]): boolean => values.some((v) => v.toLowerCase() === text(r[field]).toLowerCase());
