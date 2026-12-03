import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { QueryableField } from "@/lib/api/query";
import type { TenantFeatures } from "@/lib/constants";
import { loadActorNames } from "@/lib/actorNames";
import { fetchAllRows } from "@/lib/import/server";
import { readAllPages, type PgError } from "@/lib/pagedRead";
import { tenantToday } from "@/lib/tenantClock";
import { isMissingSchema } from "@/lib/tender/server";
import { isLate, readiness, submissionCheck } from "./rules";
import type { BidAction, BidFile, BidSetup, Requirement } from "./types";

// The machine view of a tender's technical bid for the v1 API, MCP and Talk to data: one loader per list, so they cannot drift. Every
// column is named here. A workspace without the module, and a database without migration 0264, answer with nothing.
//
// DELIBERATELY NOT SELECTED OR RETURNED on these surfaces: the register's amount (an internal cost allowance); where a document's bytes
// are (storage_path), its hash and the AI summary of it; the text quoted from a client's document; answer notes and custom data; who
// allowed AI reading and the reason written to override the submission block. apiRows.test.ts fails the build if a select names one.

const deal: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "tender_id", type: "string" },
  { path: "tender_ref", type: "string", searchable: true },
  { path: "tender_no", type: "string", searchable: true },
];

export const TENDER_REQUIREMENT_FIELDS: QueryableField[] = [
  ...deal,
  { path: "title", type: "string", searchable: true },
  { path: "points", type: "number" },
  { path: "mandatory", type: "boolean" },
  { path: "department", type: "string", searchable: true },
  { path: "owner_name", type: "string", searchable: true },
  { path: "due_date", type: "date" },
  { path: "status", type: "string" },
  { path: "late", type: "boolean" },
  { path: "source_ref", type: "string", searchable: true },
  { path: "source_page", type: "number" },
  { path: "created_at", type: "date" },
  { path: "updated_at", type: "date" },
];

export const TENDER_ACTION_FIELDS: QueryableField[] = [
  ...deal,
  { path: "kind", type: "string" },
  { path: "title", type: "string", searchable: true },
  { path: "detail", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "department", type: "string", searchable: true },
  { path: "owner_name", type: "string", searchable: true },
  { path: "due_date", type: "date" },
  { path: "late", type: "boolean" },
  { path: "points", type: "number" },
  { path: "mandatory", type: "boolean" },
  { path: "requirement_id", type: "string" },
  { path: "source_page", type: "number" },
  { path: "source_checked", type: "boolean" },
  { path: "created_via", type: "string" },
  { path: "created_at", type: "date" },
  { path: "updated_at", type: "date" },
];

export const TENDER_DOCUMENT_FIELDS: QueryableField[] = [
  ...deal,
  { path: "kind", type: "string" },
  { path: "name", type: "string", searchable: true },
  { path: "doc_type", type: "string", searchable: true },
  { path: "addendum_no", type: "number" },
  { path: "mime", type: "string" },
  { path: "size_bytes", type: "number" },
  { path: "pages", type: "number" },
  { path: "state", type: "string" },
  { path: "state_note", type: "string" },
  { path: "requirement_id", type: "string" },
  { path: "created_at", type: "date" },
];

export const TENDER_SCHEDULE_FIELDS: QueryableField[] = [
  ...deal,
  { path: "name", type: "string", searchable: true },
  { path: "start_week", type: "number" },
  { path: "weeks", type: "number" },
  { path: "people", type: "number" },
  { path: "man_hours", type: "number" },
  { path: "equipment", type: "string", searchable: true },
  { path: "source", type: "string" },
];

export const TENDER_REGISTER_FIELDS: QueryableField[] = [
  ...deal,
  { path: "kind", type: "string" },
  { path: "title", type: "string", searchable: true },
  { path: "department", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "cover", type: "string", searchable: true },
  { path: "likelihood", type: "string" },
  { path: "impact", type: "string" },
  { path: "owner_name", type: "string", searchable: true },
  { path: "created_at", type: "date" },
  { path: "updated_at", type: "date" },
];

const REQUIREMENT_COLS = "id, opportunity_id, title, points, mandatory, department, owner_user_id, due_date, status, source_ref, source_page, sort_order, created_at, updated_at";
const ACTION_COLS = "id, opportunity_id, kind, title, detail, status, department, owner_user_id, due_date, points, mandatory, requirement_id, source_page, source_checked, created_via, created_at, updated_at";
const DOCUMENT_COLS = "id, opportunity_id, kind, name, doc_type, addendum_no, mime, size_bytes, pages, state, state_note, requirement_id, created_at";
const SCHEDULE_COLS = "id, opportunity_id, name, start_week, weeks, people, man_hours, equipment, source, sort_order";
const REGISTER_COLS = "id, opportunity_id, kind, title, department, status, cover, likelihood, impact, owner_user_id, sort_order, created_at, updated_at";
const SETUP_COLS = "opportunity_id, ask, size, pass_mark, files_checked_at, override_reason, technical_result, technical_result_at";

type Raw = Record<string, unknown>;
type Deal = { tender_ref: string | null; tender_no: string | null };
type Page = PromiseLike<{ data: unknown; error: PgError }>;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

/** The module and the two it stands on. Read from the workspace row, so a caller that only knows a tenant id is gated too. */
export async function technicalBidOn(admin: SupabaseClient, tenantId: string): Promise<boolean> {
  const { data } = await admin.from("tenants").select("features").eq("id", tenantId).maybeSingle();
  const f = (data as { features?: Partial<TenantFeatures> | null } | null)?.features;
  return f?.technical_bid === true && f?.gcc_tender === true && f?.pipeline === true;
}

/** A missing table or column is "nothing yet". Any other failure is a failure: an empty list would read as "there is nothing". */
async function rowsOf(run: (from: number, to: number) => Page): Promise<Raw[]> {
  const { data, error } = await readAllPages<Raw>(run);
  if (error) {
    if (isMissingSchema(error)) return [];
    throw new Error(`technical bid read failed: ${error.message}`);
  }
  return data ?? [];
}

/** The tender deals of this workspace (one, when named): a row that belongs to none of them is never returned. */
async function tenderDeals(admin: SupabaseClient, tenantId: string, opportunityId?: string): Promise<Map<string, Deal>> {
  const tenders = await rowsOf((lo, hi) => {
    const q = admin.from("opportunity_tenders").select("opportunity_id, tender_no").eq("tenant_id", tenantId);
    return (opportunityId ? q.eq("opportunity_id", opportunityId) : q).order("opportunity_id", { ascending: true }).range(lo, hi);
  });
  if (tenders.length === 0) return new Map();
  let deals: { id: string; ref: string | null }[];
  if (opportunityId) {
    const { data } = await admin.from("opportunities").select("id, ref").eq("tenant_id", tenantId).eq("id", opportunityId).maybeSingle();
    deals = data ? [data as { id: string; ref: string | null }] : [];
  } else {
    deals = await fetchAllRows<{ id: string; ref: string | null }>(admin, "opportunities", "id, ref", tenantId);
  }
  const refs = new Map(deals.map((d) => [d.id, d.ref]));
  return new Map(
    tenders.filter((t) => refs.has(String(t.opportunity_id))).map((t) => [String(t.opportunity_id), { tender_ref: refs.get(String(t.opportunity_id)) ?? null, tender_no: str(t.tender_no) }]),
  );
}

/** Names only, never an e-mail address. In chunks: a workspace-wide list can name many people. */
async function ownerNamesOf(admin: SupabaseClient, tenantId: string, rows: readonly Raw[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((r) => str(r.owner_user_id)).filter((x): x is string => !!x))];
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 150) {
    for (const [id, name] of await loadActorNames(admin, tenantId, ids.slice(i, i + 150))) out.set(id, name);
  }
  return out;
}

const bySort = (a: Raw, b: Raw, ...keys: string[]): number => {
  for (const k of ["opportunity_id", ...keys, "id"]) {
    const x = a[k] ?? "";
    const y = b[k] ?? "";
    const d = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    if (d !== 0) return d;
  }
  return 0;
};

async function listFor(
  admin: SupabaseClient,
  tenantId: string,
  opportunityId: string | undefined,
  read: (from: number, to: number) => Page,
  sortKeys: string[],
): Promise<{ deals: Map<string, Deal>; rows: Raw[] }> {
  const none = { deals: new Map<string, Deal>(), rows: [] };
  if (!(await technicalBidOn(admin, tenantId))) return none;
  const deals = await tenderDeals(admin, tenantId, opportunityId);
  if (deals.size === 0) return none;
  const rows = (await rowsOf(read)).filter((r) => deals.has(String(r.opportunity_id)));
  return { deals, rows: rows.sort((a, b) => bySort(a, b, ...sortKeys)) };
}

const head = (r: Raw, deals: Map<string, Deal>) => {
  const tenderId = String(r.opportunity_id);
  const d = deals.get(tenderId)!;
  return { id: String(r.id), tender_id: tenderId, tender_ref: d.tender_ref, tender_no: d.tender_no, _links: { tender: `/api/v1/tenders/${tenderId}` } };
};

export async function loadRequirementRowsForApi(admin: SupabaseClient, tenantId: string, opportunityId?: string): Promise<Record<string, unknown>[]> {
  const { deals, rows } = await listFor(admin, tenantId, opportunityId, (lo, hi) => {
    const q = admin.from("tender_requirements").select(REQUIREMENT_COLS).eq("tenant_id", tenantId);
    return (opportunityId ? q.eq("opportunity_id", opportunityId) : q).order("id", { ascending: true }).range(lo, hi);
  }, ["sort_order", "created_at"]);
  if (rows.length === 0) return [];
  const [names, today] = await Promise.all([ownerNamesOf(admin, tenantId, rows), tenantToday(tenantId)]);
  return rows.map((r) => ({
    ...head(r, deals),
    title: r.title,
    points: num(r.points) ?? 0,
    mandatory: r.mandatory === true,
    department: str(r.department),
    owner_name: names.get(String(r.owner_user_id ?? "")) ?? null,
    due_date: str(r.due_date),
    status: r.status,
    late: isLate({ due_date: str(r.due_date), status: r.status as Requirement["status"] }, today),
    source_ref: str(r.source_ref),
    source_page: num(r.source_page),
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
}

export async function loadActionRowsForApi(admin: SupabaseClient, tenantId: string, opportunityId?: string): Promise<Record<string, unknown>[]> {
  const { deals, rows } = await listFor(admin, tenantId, opportunityId, (lo, hi) => {
    const q = admin.from("tender_bid_actions").select(ACTION_COLS).eq("tenant_id", tenantId);
    return (opportunityId ? q.eq("opportunity_id", opportunityId) : q).order("id", { ascending: true }).range(lo, hi);
  }, ["created_at"]);
  if (rows.length === 0) return [];
  const [names, today] = await Promise.all([ownerNamesOf(admin, tenantId, rows), tenantToday(tenantId)]);
  return rows.map((r) => {
    const due = str(r.due_date);
    return {
      ...head(r, deals),
      kind: r.kind,
      title: r.title,
      detail: str(r.detail),
      status: r.status,
      department: str(r.department),
      owner_name: names.get(String(r.owner_user_id ?? "")) ?? null,
      due_date: due,
      // Only an accepted, unfinished line can be late: a suggestion nobody took is not.
      late: r.status === "open" && !!due && due < today,
      points: num(r.points),
      mandatory: r.mandatory === true,
      requirement_id: str(r.requirement_id),
      source_page: num(r.source_page),
      source_checked: r.source_checked === true,
      created_via: r.created_via,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  });
}

export async function loadDocumentRowsForApi(admin: SupabaseClient, tenantId: string, opportunityId?: string): Promise<Record<string, unknown>[]> {
  const { deals, rows } = await listFor(admin, tenantId, opportunityId, (lo, hi) => {
    const q = admin.from("tender_bid_files").select(DOCUMENT_COLS).eq("tenant_id", tenantId);
    return (opportunityId ? q.eq("opportunity_id", opportunityId) : q).order("id", { ascending: true }).range(lo, hi);
  }, ["kind", "created_at"]);
  // A file still uploading is not a document yet.
  return rows.filter((r) => r.state !== "uploading").map((r) => ({
    ...head(r, deals),
    kind: r.kind,
    name: r.name,
    doc_type: str(r.doc_type),
    addendum_no: num(r.addendum_no),
    mime: str(r.mime),
    size_bytes: num(r.size_bytes) ?? 0,
    pages: num(r.pages),
    state: r.state,
    state_note: str(r.state_note),
    requirement_id: str(r.requirement_id),
    created_at: r.created_at,
  }));
}

export async function loadScheduleRowsForApi(admin: SupabaseClient, tenantId: string, opportunityId?: string): Promise<Record<string, unknown>[]> {
  const { deals, rows } = await listFor(admin, tenantId, opportunityId, (lo, hi) => {
    const q = admin.from("tender_schedule_activities").select(SCHEDULE_COLS).eq("tenant_id", tenantId);
    return (opportunityId ? q.eq("opportunity_id", opportunityId) : q).order("id", { ascending: true }).range(lo, hi);
  }, ["start_week", "sort_order"]);
  return rows.map((r) => ({
    ...head(r, deals),
    name: r.name,
    start_week: num(r.start_week),
    weeks: num(r.weeks),
    people: num(r.people) ?? 0,
    man_hours: num(r.man_hours) ?? 0,
    equipment: str(r.equipment),
    source: r.source,
  }));
}

export async function loadRegisterRowsForApi(admin: SupabaseClient, tenantId: string, opportunityId?: string): Promise<Record<string, unknown>[]> {
  const { deals, rows } = await listFor(admin, tenantId, opportunityId, (lo, hi) => {
    const q = admin.from("tender_bid_register").select(REGISTER_COLS).eq("tenant_id", tenantId);
    return (opportunityId ? q.eq("opportunity_id", opportunityId) : q).order("id", { ascending: true }).range(lo, hi);
  }, ["kind", "sort_order", "created_at"]);
  if (rows.length === 0) return [];
  const names = await ownerNamesOf(admin, tenantId, rows);
  return rows.map((r) => ({
    ...head(r, deals),
    kind: r.kind,
    title: r.title,
    department: str(r.department),
    status: r.status,
    cover: str(r.cover),
    likelihood: str(r.likelihood),
    impact: str(r.impact),
    owner_name: names.get(String(r.owner_user_id ?? "")) ?? null,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
}

export type ReadinessForApi = {
  tender_id: string;
  tender_ref: string | null;
  tender_no: string | null;
  /** Migration 0264 is not applied: nothing below says anything about the bid. */
  pending: boolean;
  /** Null until somebody has chosen the kind of bid. */
  ask: BidSetup["ask"] | null;
  size: BidSetup["size"] | null;
  pass_mark: number | null;
  technical_result: BidSetup["technical_result"] | null;
  technical_result_at: string | null;
  requirements: ReturnType<typeof readiness>;
  submission: {
    applies: boolean;
    blocked: boolean;
    overridden: boolean;
    blockers: { code: string; title: string }[];
    warnings: { code: string; title: string }[];
  };
};

/**
 * Where one tender stands, by the same rules the screen and the send routes use (rules.ts). Null when the workspace has no technical bid
 * or the deal is not a tender of it. A failed read throws: it must never read as "ready to send".
 */
export async function loadReadinessForApi(admin: SupabaseClient, tenantId: string, opportunityId: string): Promise<ReadinessForApi | null> {
  if (!(await technicalBidOn(admin, tenantId))) return null;
  const found = (await tenderDeals(admin, tenantId, opportunityId)).get(opportunityId);
  if (!found) return null;

  const setupRead = await admin.from("tender_bid_setup").select(SETUP_COLS).eq("tenant_id", tenantId).eq("opportunity_id", opportunityId).maybeSingle();
  if (setupRead.error && !isMissingSchema(setupRead.error)) throw new Error(`technical bid read failed: ${setupRead.error.message}`);
  const pending = !!setupRead.error;
  const raw = (setupRead.data ?? null) as unknown as BidSetup | null;
  const setup = raw ? { ...raw, pass_mark: num(raw.pass_mark) } : null;

  const own = (table: string, columns: string) => rowsOf((lo, hi) => admin.from(table).select(columns).eq("tenant_id", tenantId).eq("opportunity_id", opportunityId).order("id", { ascending: true }).range(lo, hi));
  const [requirementRows, fileRows, actionRows, today] = pending
    ? [[], [], [], ""]
    : await Promise.all([
      own("tender_requirements", "id, title, points, mandatory, status, due_date"),
      own("tender_bid_files", "id, kind, state, created_at"),
      own("tender_bid_actions", "id, status"),
      tenantToday(tenantId),
    ]);
  const requirements = (requirementRows as Raw[]).map((r) => ({ ...r, points: num(r.points) ?? 0 })) as unknown as Requirement[];
  const check = submissionCheck({ setup, requirements, files: fileRows as unknown as BidFile[], actions: actionRows as unknown as BidAction[] });
  const brief = (list: { code: string; title: string }[]) => list.map(({ code, title }) => ({ code, title }));

  return {
    tender_id: opportunityId,
    tender_ref: found.tender_ref,
    tender_no: found.tender_no,
    pending,
    ask: setup?.ask ?? null,
    size: setup?.size ?? null,
    pass_mark: setup?.pass_mark ?? null,
    technical_result: setup?.technical_result ?? null,
    technical_result_at: setup?.technical_result_at ?? null,
    requirements: readiness(requirements, today as string),
    submission: { applies: check.applies, blocked: check.blocked, overridden: check.overridden, blockers: brief(check.blockers), warnings: brief(check.warnings) },
  };
}
