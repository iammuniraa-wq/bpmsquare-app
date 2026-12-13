// Send to estimation (0278): one open request per deal, kept on the deal. PURE: the body check and the view the page draws.

export const ESTIMATION_NOTE_MAX = 1000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;

export type EstimationColumns = {
  estimation_assignee?: string | null;
  estimation_due?: string | null;
  estimation_note?: string | null;
  estimation_requested_by?: string | null;
  estimation_requested_at?: string | null;
  estimation_ready_at?: string | null;
};

export type EstimationAction =
  | { action: "request"; assignee: string; due: string | null; note: string | null }
  | { action: "ready" }
  | { action: "cancel" };

/** The body of POST /api/opportunities/[id]/estimation. The assignee is only shaped here; the route checks it is a member. */
export function parseEstimationAction(body: unknown): { ok: true; value: EstimationAction } | { ok: false; error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (b.action === "ready") return { ok: true, value: { action: "ready" } };
  if (b.action === "cancel") return { ok: true, value: { action: "cancel" } };
  if (b.action !== "request") return { ok: false, error: "action must be request, ready or cancel" };
  if (typeof b.assignee !== "string" || !UUID.test(b.assignee)) return { ok: false, error: "Pick the estimator" };
  let due: string | null = null;
  if (b.due !== undefined && b.due !== null && b.due !== "") {
    if (typeof b.due !== "string" || !DAY.test(b.due) || Number.isNaN(Date.parse(`${b.due}T00:00:00Z`))) return { ok: false, error: "The due date is not a date" };
    due = b.due;
  }
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (note.length > ESTIMATION_NOTE_MAX) return { ok: false, error: `The note is too long (${ESTIMATION_NOTE_MAX} characters at most)` };
  return { ok: true, value: { action: "request", assignee: b.assignee, due, note: note || null } };
}

export type EstimationState = "none" | "open" | "ready";

export function estimationState(c: EstimationColumns): EstimationState {
  if (!c.estimation_requested_at) return "none";
  return c.estimation_ready_at ? "ready" : "open";
}

/** "Open" past its due date (the workspace's own today). */
export function estimationLate(c: EstimationColumns, todayKey: string): boolean {
  return estimationState(c) === "open" && !!c.estimation_due && c.estimation_due < todayKey;
}

export type EstimationView = {
  state: EstimationState;
  assigneeId: string | null;
  assigneeName: string | null;
  due: string | null;
  note: string | null;
  requestedByName: string | null;
  requestedAt: string | null;
  readyAt: string | null;
  /** The caller may send (or re-send) the deal to estimation. */
  canSend: boolean;
  /** The caller may say the estimate is ready (the estimator, an estimates editor, an admin). */
  canReady: boolean;
  /** The caller may withdraw the open request (who asked, the deal owner, an admin). */
  canCancel: boolean;
  /** 0278 is not applied yet: the button says so instead of failing. */
  pending: boolean;
};
