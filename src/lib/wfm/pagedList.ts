// WFM history lists (corrections, OT, rechecks, leave, OT/WFH requests, clarifications) were read whole, newest first,
// with no limit: they grew for ever and PostgREST cut them silently at 1000 rows. Owner decision 2026-12-27: a list
// shows the last 12 months by default and loads older rows only when asked ("Show older"), read on the server.
//
// Pending (operational) queues are never date-bounded: an old request still waiting must not disappear.

export const HISTORY_MONTHS = 12;
export const DEFAULT_LIST_PAGE_SIZE = 20;
export const MAX_LIST_PAGE_SIZE = 100;

export type ListParams = {
  /** ISO date (YYYY-MM-DD): rows before it are left out. Null = everything (older=1, or a pending queue). */
  since: string | null;
  /** Server paging; null keeps the plain array response. */
  page: { page: number; pageSize: number } | null;
};

/** The first day kept by default: the same calendar day HISTORY_MONTHS months ago (UTC). */
export function historyCutoff(now: Date = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - HISTORY_MONTHS, now.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

export function readListParams(sp: URLSearchParams, opts: { pending?: boolean; now?: Date } = {}): ListParams {
  const older = sp.get("older") === "1";
  const since = older || opts.pending ? null : historyCutoff(opts.now);
  const rawPage = sp.get("page");
  if (rawPage === null) return { since, page: null };
  const page = Math.max(1, Math.floor(Number(rawPage)) || 1);
  const pageSize = Math.min(MAX_LIST_PAGE_SIZE, Math.max(1, Math.floor(Number(sp.get("page_size"))) || DEFAULT_LIST_PAGE_SIZE));
  return { since, page: { page, pageSize } };
}

/** The query shape this needs; a Supabase filter builder fits it. */
export interface ListQuery<Q> {
  or(filter: string): Q;
  range(from: number, to: number): Q;
}

/**
 * The PostgREST filter for "recent, or still open": rows on or after `since`, plus any row whose status is one of
 * `keepStatuses` however old (a request still waiting never drops out of view).
 */
export function recentOrOpenFilter(dateColumn: string, since: string, keepStatuses: readonly string[] = []): string {
  const recent = `${dateColumn}.gte.${since}`;
  return keepStatuses.length ? `${recent},status.in.(${keepStatuses.join(",")})` : recent;
}

/** Applies the date bound and, when paged, the range. Tenant and scope filters must already be on the query. */
export function boundList<Q extends ListQuery<Q>>(query: Q, params: ListParams, dateColumn: string, keepStatuses: readonly string[] = []): Q {
  let q = params.since ? query.or(recentOrOpenFilter(dateColumn, params.since, keepStatuses)) : query;
  if (params.page) {
    const from = (params.page.page - 1) * params.page.pageSize;
    q = q.range(from, from + params.page.pageSize - 1);
  }
  return q;
}

export type ListEnvelope<T> = { rows: T[]; total: number; page: number; page_size: number; since: string | null };

/** The response body: the plain array as before, or the paged envelope when `page` was asked for. */
export function listBody<T>(rows: T[], count: number | null | undefined, params: ListParams): T[] | ListEnvelope<T> {
  if (!params.page) return rows;
  return { rows, total: count ?? rows.length, page: params.page.page, page_size: params.page.pageSize, since: params.since };
}

/** Select options: an exact count only when paged (it costs a second scan otherwise). */
export const countOption = (params: ListParams): { count: "exact" } | undefined => (params.page ? { count: "exact" } : undefined);
