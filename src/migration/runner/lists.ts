import type { Scalar, TargetAdapter, OnlineClient } from "../contract";
import type { Scope } from "../modules/types";
import { StepError } from "./util";

// Reading the records of one set-up list for one company, whichever way D365 keeps the company: in dataAreaId, in a field of its own, or not at all.

export type Row = Record<string, Scalar>;
const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;

export function company(scope: Scope, code: string): { company: string | null; filter?: string } {
  if (scope === "co") return { company: code };
  if (scope === "shared") return { company: null };
  return { company: null, filter: `${scope.companyField} eq ${q(code)}` };
}

/** How many records the list holds for one company, without reading them; null when it cannot be counted. */
export async function countList(adapter: TargetAdapter, client: OnlineClient, p: { set: string; scope: Scope; company: string }): Promise<number | null> {
  if (!adapter.count) return null;
  const c = company(p.scope, p.company);
  return adapter.count(client, { set: p.set, company: c.company, filter: c.filter });
}

/** The records, or null when D365 has no such list or no right to read it. A 429 and a lost connection are thrown. */
export async function readList(adapter: TargetAdapter, client: OnlineClient, p: { set: string; scope: Scope; company: string; select: string[]; why?: { message: string | null } }): Promise<Row[] | null> {
  if (!adapter.records) throw new StepError("This system cannot be read", "plan");
  const c = company(p.scope, p.company);
  return adapter.records(client, { set: p.set, company: c.company, filter: c.filter, select: p.select, why: p.why });
}
