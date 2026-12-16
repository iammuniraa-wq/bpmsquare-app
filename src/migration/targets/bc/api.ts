import { OnlineError, type OnlineClient } from "../../contract";

// The calls to Business Central online: API v2.0 (records, $batch) and the automation API (companies, configuration packages).
// Checked against the API pages of the open-source code (microsoft/BCApps, src/Apps/W1/APIV2) and Microsoft Learn
// (dev-itpro/administration/itpro-introduction-to-automation-apis), 2026-12-16.

export const API = "/api/v2.0";
export const AUTOMATION = "/api/microsoft/automation/v2.0";
/** Company.Name is Text[30]. */
export const COMPANY_NAME_MAX = 30;
/** Gen. Journal Batch.Name and Item Journal Batch.Name are Code[10]. */
export const BATCH_NAME_MAX = 10;
const BATCH_SIZE = 100;

export type BcCompany = { id: string; name: string; displayName?: string | null };
type Page<T> = { value?: T[]; "@odata.nextLink"?: string };

export const lit = (s: string): string => `'${s.replace(/'/g, "''")}'`;
export const cut = (s: string, max = 300): string => (s.length > max ? s.slice(0, max - 1) + "…" : s);
export const query = (o: { filter?: string; select?: string; top?: number; expand?: string }): string => {
  const parts = [o.filter ? `$filter=${encodeURIComponent(o.filter)}` : "", o.select ? `$select=${o.select}` : "", o.expand ? `$expand=${o.expand}` : "", o.top ? `$top=${o.top}` : ""].filter(Boolean);
  return parts.length ? `?${parts.join("&")}` : "";
};

/** Every page of a list. */
export async function all<T>(client: OnlineClient, path: string, max = 200000): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = path;
  while (next && out.length < max) {
    const page: Page<T> = await client.get<Page<T>>(next);
    out.push(...(page?.value ?? []));
    next = page?.["@odata.nextLink"];
  }
  return out;
}

/** Records whose `prop` is one of `values`, read in small filters so the address stays short. */
export async function byValues<T>(client: OnlineClient, path: string, prop: string, values: string[], select: string): Promise<T[]> {
  const out: T[] = [];
  const unique = [...new Set(values.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 20) {
    out.push(...await all<T>(client, path + query({ filter: unique.slice(i, i + 20).map((v) => `${prop} eq ${lit(v)}`).join(" or "), select })));
  }
  return out;
}

// The id of a company never changes while one client lives; a new client (a new request) asks again.
const known = new WeakMap<OnlineClient, Map<string, BcCompany>>();
export const forget = (client: OnlineClient): void => { known.delete(client); };
export const listCompanies = (client: OnlineClient): Promise<BcCompany[]> => all<BcCompany>(client, `${API}/companies`);

/** `company` is the name of the company (what our company code becomes), its display name, or its id. */
export async function findCompany(client: OnlineClient, company: string): Promise<BcCompany | null> {
  const want = company.trim().toLowerCase();
  if (!want) return null;
  const cache = known.get(client) ?? new Map<string, BcCompany>();
  known.set(client, cache);
  const hit = cache.get(want);
  if (hit) return hit;
  const list = await listCompanies(client);
  const found = list.find((c) => c.name.toLowerCase() === want) ?? list.find((c) => (c.displayName ?? "").toLowerCase() === want) ?? list.find((c) => c.id.toLowerCase() === want) ?? null;
  if (found) cache.set(want, found);
  return found;
}
export async function companyOf(client: OnlineClient, company: string): Promise<BcCompany> {
  const c = await findCompany(client, company);
  if (!c) throw new OnlineError(`Company ${company} does not exist in Business Central.`, 404);
  return c;
}
export const co = (c: BcCompany | string): string => `companies(${typeof c === "string" ? c : c.id})`;

// ---- $batch ----------------------------------------------------------------------------------------------------------------------------

export type Op = { id: string; method: "GET" | "POST" | "PATCH" | "DELETE"; url: string; body?: unknown };
export type Answer = { status: number; body: unknown };

/** The text Business Central gives for a refused operation, without its correlation id. */
export function errorText(body: unknown, status: number): string {
  const e = (body as { error?: { message?: string; code?: string } } | null)?.error;
  const text = (e?.message ?? e?.code ?? "").replace(/\s*CorrelationId:[\s\S]*$/, "").trim();
  return cut(text || `Business Central refused the record (${status}).`);
}

// UNVERIFIED: the JSON form of $batch ({requests:[{method,id,url,headers,body}]} -> {responses:[{id,status,body}]}), its limit of 100
// operations and If-Match inside it. Written from the OData JSON batch format; the Learn page could not be opened.
/** Runs the operations in JSON batches of 100. Each operation succeeds or fails on its own; `url` is relative to /api/v2.0. */
export async function batch(client: OnlineClient, ops: Op[]): Promise<Map<string, Answer>> {
  const out = new Map<string, Answer>();
  for (let i = 0; i < ops.length; i += BATCH_SIZE) {
    const requests = ops.slice(i, i + BATCH_SIZE).map((o) => ({
      method: o.method, id: o.id, url: o.url,
      headers: { "Content-Type": "application/json", ...(o.method === "PATCH" || o.method === "DELETE" ? { "If-Match": "*" } : {}) },
      ...(o.body === undefined ? {} : { body: o.body }),
    }));
    const res = await client.post<{ responses?: { id: string; status: number; body?: unknown }[] }>(`${API}/$batch`, { requests });
    for (const r of res?.responses ?? []) out.set(String(r.id), { status: Number(r.status), body: r.body ?? null });
  }
  for (const o of ops) if (!out.has(o.id)) out.set(o.id, { status: 0, body: { error: { message: "Business Central gave no answer for this record." } } });
  return out;
}
export const ok = (a: Answer | undefined): boolean => !!a && a.status >= 200 && a.status < 300;

// ---- configuration packages ------------------------------------------------------------------------------------------------------------

/** importStatus and applyStatus: No, Scheduled, InProgress, Completed, Error (table 8623 "Config. Package"). */
export type PackageState = {
  id: string; code: string; importStatus: string; applyStatus: string; importError?: string | null; applyError?: string | null;
  numberOfErrors?: number | null; numberOfRecords?: number | null;
};
const packages = (companyId: string): string => `${AUTOMATION}/${co(companyId)}/configurationPackages`;

/** Creates the package, uploads the file and asks for the import. The import runs in the background of Business Central. */
export async function sendPackage(client: OnlineClient, companyId: string, p: { code: string; name: string; file: Uint8Array }): Promise<string> {
  const made = await client.post<{ id: string }>(packages(companyId), { code: p.code, packageName: p.name.slice(0, 50) });
  if (!made?.id) throw new OnlineError("Business Central did not create the configuration package.", 502);
  await client.putBytes(`${packages(companyId)}(${made.id})/file(${lit(p.code)})/content`, p.file, { contentType: "application/octet-stream", signed: false, method: "PATCH", headers: { "If-Match": "*" } });
  await client.post(`${packages(companyId)}(${made.id})/Microsoft.NAV.import`);
  return made.id;
}
export const packageState = (client: OnlineClient, companyId: string, id: string): Promise<PackageState> => client.get<PackageState>(`${packages(companyId)}(${id})`);
export const applyPackage = (client: OnlineClient, companyId: string, id: string): Promise<unknown> => client.post(`${packages(companyId)}(${id})/Microsoft.NAV.apply`);

/** Why records of a package failed, per table and record number (the position of the record in the file, from 1). Null: not available.
 *  The automation API gives only the number of errors. The texts are in table 8617 "Config. Package Error", which no standard API shows;
 *  they can be read when the client publishes page 8616 as a web service with this name. */
export const ERRORS_SERVICE = "ConfigPackageErrors";
export async function packageErrors(client: OnlineClient, companyName: string, code: string): Promise<Map<number, Map<number, string>> | null> {
  try {
    // UNVERIFIED: the property names of that web service (Package_Code, Table_ID, Record_No, Field_Name, Error_Text). They follow the usual
    // naming of page web services, with the key fields of the table added; not tried against a live system.
    const rows = await all<Record<string, unknown>>(client, `/ODataV4/Company(${lit(companyName)})/${ERRORS_SERVICE}${query({ filter: `Package_Code eq ${lit(code)}` })}`, 5000);
    const out = new Map<number, Map<number, string>>();
    for (const r of rows) {
      const table = Number(r.Table_ID), record = Number(r.Record_No);
      const text = String(r.Error_Text ?? "").trim();
      if (!Number.isFinite(table) || !Number.isFinite(record) || !text) continue;
      const field = String(r.Field_Name ?? "").trim();
      const m = out.get(table) ?? new Map<number, string>();
      if (!m.has(record)) m.set(record, cut(field ? `${field}: ${text}` : text));
      out.set(table, m);
    }
    return out;
  } catch {
    return null;
  }
}
