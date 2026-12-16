// D365 insights, the pure half (docs/design/pcbs-d365-insights-2026-12-07.md). Client-safe: no server imports. What a status means, how a
// row of the ERP becomes a row of ours, how a project is told from an item number, and the filters a read sends. Every F&O name here arrives as
// DATA (the entity's field map under Mapping); nothing is hard-coded to one company, project prefix or status wording.

import type { D365Config, D365EntityConfig } from "@/lib/connectors/d365/types";

// ── Defaults ────────────────────────────────────────────────────────────────

/** Statuses (as F&O words them) that mean the order is done. Compared without case, spaces or punctuation. */
export const DEFAULT_FINISHED_STATUSES = ["Ended", "ReportedFinished", "ReportedAsFinished", "Completed"];
export const DEFAULT_STARTED_STATUSES = ["StartedUp", "Started"];
/** Per entity and tenant: more rows than this and the read says the scope is too large (the owner decision of 2026-12-07 keeps it configurable). */
export const DEFAULT_MAX_ROWS = 50_000;
/** One run never keeps more than this many rows; the rest is read by the next run. */
export const RUN_ROW_CAP = 20_000;
export const DEFAULT_FINISHED_MONTHS = 12;
export const DEFAULT_ITEM_SEPARATOR = "-";
/** The order statuses in the order F&O walks them, for a stacked bar; anything else follows alphabetically. */
export const STATUS_ORDER = ["Created", "Estimated", "Scheduled", "Released", "StartedUp", "Started", "ReportedFinished", "ReportedAsFinished", "Completed", "Ended"];

const STATUS_LABELS: Record<string, string> = { startedup: "Started", started: "Started", reportedfinished: "Reported finished", reportedasfinished: "Reported finished", completed: "Completed", ended: "Ended" };
/** The words a person reads for an F&O status name ("StartedUp" is "Started"). An unknown one is its own name with the camel-case humps spaced out. */
export function statusLabel(status: string | null | undefined): string {
  if (!status || !status.trim()) return "No status";
  const known = STATUS_LABELS[norm(status)];
  if (known) return known;
  return /^[A-Za-z]+$/.test(status.trim()) ? status.trim().replace(/([a-z])([A-Z])/g, "$1 $2") : status.trim();
}

/** A Postgres/PostgREST error that really is "our read-back tables or columns are missing": the code says so, or the message names one of our tables. A message from F&O or anything else is never one. */
const OUR_TABLES = /erp_production_orders|erp_item_requirements|project_erp_state|project_kpi_snapshots/;
export function isReadbackSchemaPending(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  if ((e as { name?: string }).name === "D365Error" || typeof (e as { status?: unknown }).status === "number") return false;
  const { code, message } = e as { code?: unknown; message?: unknown };
  if (typeof code !== "string") return false;
  const msg = typeof message === "string" ? message : "";
  if (code === "42P01" || code === "PGRST205") return OUR_TABLES.test(msg) || msg === "";
  if (code === "42703" || code === "PGRST204") return OUR_TABLES.test(msg);
  return false;
}

export const READBACK_PENDING = "A database update is needed first (supabase/migrations/0270_erp_readback.sql).";
export const SCOPE_TOO_LARGE = "Scope too large: narrow the linked projects.";

export type Insights = NonNullable<D365Config["insights"]>;

export function insightsSettings(cfg: Pick<D365Config, "insights">): Required<Pick<Insights, "finished_statuses" | "started_statuses" | "max_rows" | "item_separator" | "finished_months">> & { open_filter: string | null } {
  const i = cfg.insights ?? {};
  const list = (v: unknown, d: string[]) => (Array.isArray(v) && v.length ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, 30) : d);
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : d);
  return {
    finished_statuses: list(i.finished_statuses, DEFAULT_FINISHED_STATUSES),
    started_statuses: list(i.started_statuses, DEFAULT_STARTED_STATUSES),
    max_rows: num(i.max_rows, DEFAULT_MAX_ROWS, 1000, 500_000),
    item_separator: typeof i.item_separator === "string" && i.item_separator.length <= 3 ? i.item_separator : DEFAULT_ITEM_SEPARATOR,
    finished_months: num(i.finished_months, DEFAULT_FINISHED_MONTHS, 1, 120),
    open_filter: typeof i.open_filter === "string" && i.open_filter.trim() ? i.open_filter.trim().slice(0, 500) : null,
  };
}

// ── Status ──────────────────────────────────────────────────────────────────

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function statusIn(status: string | null | undefined, list: readonly string[]): boolean {
  if (!status) return false;
  const n = norm(status);
  return list.some((x) => norm(x) === n);
}

export type OrderKind = "finished" | "started" | "open";
export function orderKind(status: string | null | undefined, s: { finished_statuses: readonly string[]; started_statuses: readonly string[] }): OrderKind {
  if (statusIn(status, s.finished_statuses)) return "finished";
  if (statusIn(status, s.started_statuses)) return "started";
  return "open";
}

/** Late = not finished and its delivery date is before today. A missing date is never late (it is "no date"). `today` is YYYY-MM-DD. */
export function isLate(order: { status: string | null; due_date: string | null }, finished: readonly string[], today: string): boolean {
  if (!order.due_date || statusIn(order.status, finished)) return false;
  return order.due_date < today;
}

export function sortStatuses(statuses: readonly string[]): string[] {
  const rank = (s: string) => { const i = STATUS_ORDER.findIndex((x) => norm(x) === norm(s)); return i < 0 ? STATUS_ORDER.length : i; };
  return [...statuses].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// ── Values ──────────────────────────────────────────────────────────────────

/** An F&O date or datetime to YYYY-MM-DD. The 1900-01-01 date F&O uses for "no date" is no date. */
export function dateOnly(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v.trim());
  if (!m) return null;
  if (m[1] <= "1900") return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function numberOrNull(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function text(v: unknown, max = 200): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

// ── Mapping a row ───────────────────────────────────────────────────────────

export type ProductionOrderRow = {
  external_id: string; order_ref: string; project_ref: string | null; item_ref: string | null; item_name: string | null; status: string | null;
  qty: number | null; qty_remaining: number | null; due_date: string | null; started_at: string | null;
};
export type RequirementRow = {
  external_id: string; project_ref: string | null; customer_ref: string | null; item_ref: string | null; line_ref: string | null; qty: number | null;
  requested_date: string | null; shipping_date: string | null; status: string | null; production_order_ref: string | null;
};

type Raw = Record<string, unknown>;
const pick = (row: Raw, map: Record<string, string>, col: string): unknown => (map[col] ? row[map[col]] : undefined);

/** `null` when the row has no order number: it cannot be told from another and is counted as skipped. */
export function mapProductionOrder(row: Raw, map: Record<string, string>): ProductionOrderRow | null {
  const order_ref = text(pick(row, map, "order_ref"));
  if (!order_ref) return null;
  return {
    external_id: order_ref, order_ref,
    project_ref: text(pick(row, map, "project_ref"), 60), item_ref: text(pick(row, map, "item_ref"), 100), item_name: text(pick(row, map, "item_name"), 200),
    status: text(pick(row, map, "status"), 60), qty: numberOrNull(pick(row, map, "qty")), qty_remaining: numberOrNull(pick(row, map, "qty_remaining")),
    due_date: dateOnly(pick(row, map, "due_date")), started_at: dateOnly(pick(row, map, "started_at")),
  };
}

/** The key of a requirement is the project, the item and (when the ERP names one) its line: F&O has no single id on this entity. */
export function mapRequirement(row: Raw, map: Record<string, string>): RequirementRow | null {
  const project_ref = text(pick(row, map, "project_ref"), 60);
  const item_ref = text(pick(row, map, "item_ref"), 100);
  if (!project_ref || !item_ref) return null;
  const line_ref = text(pick(row, map, "line_ref"), 60);
  // F&O has one reference number for several kinds of reference; it is a production order only when the reference type says Production (when the type is mapped).
  const refType = map.reference_type ? text(pick(row, map, "reference_type"), 40) : null;
  const isProduction = !map.reference_type || (refType !== null && norm(refType) === "production");
  return {
    external_id: [project_ref, item_ref, line_ref ?? ""].join("|").slice(0, 300), project_ref, item_ref, line_ref,
    customer_ref: text(pick(row, map, "customer_ref"), 60), qty: numberOrNull(pick(row, map, "qty")),
    requested_date: dateOnly(pick(row, map, "requested_date")), shipping_date: dateOnly(pick(row, map, "shipping_date")),
    status: text(pick(row, map, "status"), 60), production_order_ref: isProduction ? text(pick(row, map, "production_order_ref"), 60) : null,
  };
}

// ── Project from an item number ─────────────────────────────────────────────

/** The project whose id the item number starts with (plus the separator), the longest id first so "P24/05" is not taken for "P24/0". */
export function projectOfItem(item: string | null, projectIds: readonly string[], separator: string): string | null {
  if (!item) return null;
  const hit = [...projectIds].sort((a, b) => b.length - a.length).find((id) => item.startsWith(id + separator));
  return hit ?? null;
}

// ── Filters ─────────────────────────────────────────────────────────────────

/** A project id is typed by a person into a contract project; only plain identifiers reach a $filter. */
export const SAFE_PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9._/ -]{0,39}$/;
const FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** OData string literal. (The connector has the same helper; repeated here so this file stays client-safe.) */
export const odataLiteral = (v: string): string => `'${v.replace(/'/g, "''")}'`;

/** F&O OData has no startswith(): a prefix is a string equality with a trailing `*`. The text is escaped first, then the `*` is added inside the quotes. */
export const wildcardLiteral = (prefix: string): string => odataLiteral(prefix + "*");

export function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export type ReadRequest = { label: string; filter: string };

/** What the read asks F&O, as a list of requests (one per group of projects, plus one for the open orders when the tenant gave a filter). */
export function planRequests(args: {
  key: "production_orders" | "item_requirements"; ec: Pick<D365EntityConfig, "field_map" | "filter">; projectIds: readonly string[]; separator: string; openFilter: string | null; groupSize?: number;
  /** Production orders only: exact item numbers made from the projects' drawings (they do not start with the project number). */
  items?: readonly string[];
}): { requests: ReadRequest[]; problem: string | null } {
  const { key, ec, separator } = args;
  const base = ec.filter?.trim() ? `(${ec.filter.trim()})` : null;
  const and = (...parts: (string | null)[]) => parts.filter(Boolean).join(" and ");
  const ids = args.projectIds.filter((id) => SAFE_PROJECT_ID.test(id));
  const projectField = ec.field_map.project_ref;
  const itemField = ec.field_map.item_ref;
  const requests: ReadRequest[] = [];
  if (projectField && !FIELD.test(projectField)) return { requests, problem: "The project field of the mapping is not a plain field name." };
  if (itemField && !FIELD.test(itemField)) return { requests, problem: "The item field of the mapping is not a plain field name." };

  const group = args.groupSize ?? (key === "item_requirements" ? 5 : 20);
  const useProject = !!projectField;
  if (ids.length) {
    if (!useProject && key === "item_requirements") return { requests, problem: "Map the project field of the item requirements (project_ref) under Mapping." };
    if (!useProject && !itemField) return { requests, problem: "Map the project field (project_ref) or the item field (item_ref) of the production orders under Mapping." };
    for (const g of chunk(ids, group)) {
      const cond = useProject
        ? g.map((id) => `${projectField} eq ${odataLiteral(id)}`).join(" or ")
        : g.map((id) => `${itemField} eq ${wildcardLiteral(id + separator)}`).join(" or ");
      requests.push({ label: g.length === 1 ? g[0] : `${g[0]} and ${g.length - 1} more`, filter: and(base, `(${cond})`) });
    }
  }
  if (key === "production_orders" && args.openFilter) requests.push({ label: "open orders", filter: and(base, `(${args.openFilter})`) });
  // Last, so a new item never moves the position an unfinished read stopped at.
  if (key === "production_orders" && itemField && args.items?.length) {
    for (const g of chunk([...args.items].sort(), 20)) requests.push({ label: g.length === 1 ? g[0] : `${g[0]} and ${g.length - 1} more`, filter: and(base, `(${g.map((i) => `${itemField} eq ${odataLiteral(i)}`).join(" or ")})`) });
  }
  return { requests, problem: null };
}

/** `since` is an ISO time: only what the ERP changed from then on. The field is read-checked as a plain name. */
export function sinceFilter(field: string | undefined, sinceIso: string | null): string | null {
  if (!field || !sinceIso || !FIELD.test(field) || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(sinceIso)) return null;
  return `${field} ge ${sinceIso}`;
}

/** The first day finished orders are still kept from, YYYY-MM-DD. */
export function finishedCutoff(now: Date, months: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, now.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

/**
 * The keep rule of the owner's decision "copy only live data": every open order, every order of a live project, and a finished order of a closed
 * project only when it ended inside the window. A finished order with no date at all is kept (nothing says it is old).
 */
export function keepProductionOrder(o: ProductionOrderRow, a: { finished: readonly string[]; liveProjectRefs: ReadonlySet<string>; cutoff: string }): boolean {
  if (!statusIn(o.status, a.finished)) return true;
  if (o.project_ref && a.liveProjectRefs.has(o.project_ref)) return true;
  const when = o.due_date ?? o.started_at;
  return !when || when >= a.cutoff;
}

// ── The progress of a read, kept in the run's watermark ─────────────────────

export type Progress = { since: string | null; passStart: string; req: number; last: string | null; scope?: string };

/** A short stable fingerprint of the project ids a read covers: a stored position is only valid for the same list. */
export function scopeHash(projectIds: readonly string[]): string {
  const s = JSON.stringify([...new Set(projectIds)].sort());
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${(h >>> 0).toString(16).padStart(8, "0")}${s.length.toString(16)}`;
}

/** `p|since|passStart|req|lastId` (or `q|scope|since|passStart|req|lastId`) while a read is unfinished, `d|iso` (or `d|iso|scope`) once it has finished. */
export function formatProgress(p: Progress): string {
  const body = [p.since ?? "", p.passStart, String(p.req), p.last ?? ""];
  return (p.scope ? ["q", p.scope, ...body] : ["p", ...body]).join("|");
}
export const formatDone = (iso: string, scope?: string): string => (scope ? `d|${iso}|${scope}` : `d|${iso}`);

export function parseWatermark(w: string | null | undefined): { kind: "none" } | { kind: "done"; at: string; scope?: string } | { kind: "progress"; progress: Progress } {
  if (!w) return { kind: "none" };
  if (w.startsWith("d|")) {
    const [at, scope] = w.slice(2).split("|");
    return /^\d{4}-/.test(at) ? { kind: "done", at, ...(scope ? { scope } : {}) } : { kind: "none" };
  }
  if (w.startsWith("p|") || w.startsWith("q|")) {
    const parts = w.split("|");
    const scope = parts[0] === "q" ? parts.splice(1, 1)[0] : undefined;
    const [, since, passStart, req, ...rest] = parts;
    const n = Number(req);
    if (!passStart || !Number.isInteger(n) || n < 0) return { kind: "none" };
    return { kind: "progress", progress: { since: since || null, passStart, req: n, last: rest.join("|") || null, ...(scope ? { scope } : {}) } };
  }
  return { kind: "none" };
}
