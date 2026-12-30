import type { CompanyFacts, FactsQuery, OnlineClient, Scalar, TargetFacts } from "../../contract";
import { OnlineError } from "../../contract";
import type { BuiltFile } from "./entities";
import { encodeTicket, send } from "./dmf";
import * as read from "./read";

// Read-only looks at the new system for the prerequisite check, the build-order levels and the "In D365" tab; and the one write of a module step.
// UNVERIFIED as a group: LegalEntities (country field), Ledgers (FiscalCalendar field) and every collection a probe or a step names.
// Whatever D365 does not answer comes back as null ("could not be read"), never as "missing".

type Row = Record<string, unknown>;
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;

async function hasRecord(client: OnlineClient, set: string, company: string | null): Promise<number | null> {
  if (!/^[A-Za-z][A-Za-z0-9_]{1,59}$/.test(set)) return null;
  const filter = company ? `&$filter=${encodeURIComponent(`dataAreaId eq ${q(company)}`)}` : "";
  return read.soft(async () => {
    const body = await client.get<{ value?: unknown[] }>(`/data/${set}?cross-company=true&$top=1${filter}`);
    return body.value?.length ? 1 : 0;
  }, null as number | null);
}

/** D365 names a sequence by its data type. Names read from PCBS UAT, 2026-12-21; the text is what the module asks for. */
// UNVERIFIED: VendAccount, by analogy with CustAccount.
const SEQUENCE_NAMES: Record<string, string> = { CustAccount: "Customer account", CustInvoiceId: "Customer invoice", CustPaymVoucher: "Customer payment voucher", VendAccount: "Vendor account" };

export async function facts(client: OnlineClient, query: FactsQuery): Promise<TargetFacts> {
  const entities = await read.soft(() => read.list(client, read.path("LegalEntities")), [] as Row[]);
  const by = new Map(entities.map((r) => [str(r.LegalEntityId).toUpperCase(), r] as const));
  const companies: Record<string, CompanyFacts> = {};
  for (const raw of query.companies) {
    const code = raw.toUpperCase();
    const le = by.get(code);
    if (!le) {
      companies[code] = { exists: false, currency: null, country: null, chart: null, calendar: null, sequences: null, probes: {} };
      continue;
    }
    const ledgerRows = await read.soft(() => read.list(client, read.path("Ledgers", { filter: `LegalEntityId eq ${q(raw)}` })), [] as Row[]);
    const ledger = ledgerRows.find((r) => str(r.LegalEntityId).toUpperCase() === code) ?? null;
    const seqRows = await read.soft(() => read.list(client, read.path("NumberSequencesV2References", { filter: `ScopeValue eq ${q(raw)}` })), null as Row[] | null);
    const probes: Record<string, number | null> = {};
    for (const p of query.probes) probes[p.id] = await hasRecord(client, p.set, p.company ? raw : null);
    companies[code] = {
      exists: true,
      currency: ledger ? str(ledger.AccountingCurrency) || null : null,
      country: str(le.Country ?? le.CountryRegionId ?? le.AddressCountryRegionId) || null,
      chart: ledger ? str(ledger.ChartOfAccounts) || null : null,
      calendar: !ledger ? false : "FiscalCalendar" in ledger ? !!str(ledger.FiscalCalendar) : null,
      sequences: seqRows ? seqRows.filter((r) => str(r.NumberSequenceCode)).map((r) => SEQUENCE_NAMES[str(r.DataTypeName)] ?? str(r.DataTypeName)) : null,
      probes,
    };
  }
  const f = await read.formats(client).catch(() => null);
  return { companies, dimensions: f ? { ledger: f.ledger?.segments ?? null, fallback: f.fallback?.segments ?? null } : null };
}

/** D365's own line of a refusal, on one line, without addresses, at most 160 characters. */
export const shortWhy = (message: string): string => message.split(/\r?\n/)[0].replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim().slice(0, 160);

export async function count(client: OnlineClient, p: { set: string; company: string | null; filter?: string }): Promise<number | null> {
  if (!/^[A-Za-z][A-Za-z0-9_]{1,59}$/.test(p.set)) return null;
  const body = await read.soft(() => client.get<{ "@odata.count"?: unknown }>(`${read.path(p.set, { company: p.company, filter: p.filter })}&$top=0&$count=true`), null);
  const n = Number(body?.["@odata.count"]);
  return body && Number.isFinite(n) ? n : null;
}

export async function records(client: OnlineClient, p: { set: string; company: string | null; select: string[]; filter?: string; why?: { message: string | null } }): Promise<Record<string, string>[] | null> {
  if (!/^[A-Za-z][A-Za-z0-9_]{1,59}$/.test(p.set) || p.select.some((s) => !/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(s))) return null;
  const rows = await read.soft(async () => {
    try {
      return await read.list(client, read.path(p.set, { company: p.company, filter: p.filter, select: p.select.length ? p.select : undefined }));
    } catch (e) {
      if (p.why && e instanceof OnlineError) p.why.message = shortWhy(e.message) || null;
      throw e;
    }
  }, null as Row[] | null);
  return rows ? rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, str(v)]))) : null;
}

/** One module step as a package: the step's mapped rows under its verified data entity. The ticket is followed with the same poll as a run. */
export async function pushEntity(client: OnlineClient, p: { step: string; entity: string; target: string; company: string; tag: string; key: string[]; columns: string[]; rows: Scalar[][] }): Promise<{ ticket: string }> {
  const file: BuiltFile = { entity: p.entity, target: p.target, key: p.key.map((k) => k.toUpperCase()), columns: p.columns.map((c) => c.toUpperCase()), rows: p.rows, owner: p.rows.map(() => "all" as const) };
  // The step is one unit: an error file hits "the step", not a single record.
  const ticket = await send(client, { object: `step-${p.step}` as never, company: p.company, tag: p.tag, keys: [p.step], built: { files: p.rows.length ? [file] : [], skipped: [] } });
  return { ticket: encodeTicket(ticket) };
}
