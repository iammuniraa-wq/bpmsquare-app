import type { BidAction, BidFile, RegisterEntry, Requirement, ScheduleActivity } from "./types";

// The columns each row is read with and the one conversion each needs: Postgres numerics arrive as text. PURE. A file's storage path and
// hash are never part of the row a screen gets.

export const REQUIREMENT_COLUMNS = "id, opportunity_id, title, points, mandatory, department, owner_user_id, due_date, status, answer_note, source_file_id, source_ref, source_page, sort_order, created_at, updated_at";
export const FILE_COLUMNS = "id, opportunity_id, kind, requirement_id, name, doc_type, addendum_no, mime, size_bytes, pages, state, state_note, summary, ask_hint, created_at";
export const ACTION_COLUMNS = "id, opportunity_id, kind, title, detail, status, owner_user_id, department, due_date, points, mandatory, source_file_id, source_page, source_quote, source_checked, requirement_id, created_via, created_at";
export const ACTIVITY_COLUMNS = "id, opportunity_id, name, start_week, weeks, people, man_hours, equipment, source, sort_order";
export const ENTRY_COLUMNS = "id, opportunity_id, kind, title, department, status, cover, likelihood, impact, amount, owner_user_id, sort_order";

export const toRequirement = (r: Requirement): Requirement => ({ ...r, points: Number(r.points) });
export const toFile = (f: BidFile): BidFile => ({ ...f, size_bytes: Number(f.size_bytes) });
export const toAction = (a: BidAction): BidAction => ({ ...a, points: a.points == null ? null : Number(a.points) });
export const toActivity = (a: ScheduleActivity): ScheduleActivity => ({ ...a, man_hours: Number(a.man_hours) });
export const toEntry = (e: RegisterEntry): RegisterEntry => ({ ...e, amount: e.amount == null ? null : Number(e.amount) });
