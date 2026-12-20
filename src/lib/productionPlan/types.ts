// Production plan: shapes shared by the server loaders and the board. Client-safe (no server imports).

export const PLAN_STATUSES = ["planned", "released", "cast", "repair"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = { planned: "Planned", released: "Released to D365", cast: "Cast", repair: "Repair" };

/** Where a release stands: waiting = queued, the D365 production-order write is not wired yet; created = D365 made the order; failed = D365 refused it. */
export type ErpState = "waiting" | "created" | "failed";

export type PlanMould = {
  id: string; name: string; kind: string; accepts: string[]; capacity_hours: number; erp_id: string | null; sort_order: number; active: boolean;
};

export type PlanEntry = {
  id: string; project_id: string; element_item_id: string; piece_no: number; mould_id: string; plan_date: string;
  hours: number; volume_m3: number | null; steel_t: number | null; status: PlanStatus;
  erp_state: ErpState | null; erp_order_ref: string | null; erp_error: string | null;
  /** The element number and the drawing, for the label (read with the entry, never stored on it). */
  sku: string; drawing_no: string | null;
};

/** One finished item of a project with the pieces still to plan. A piece of it is what one board row holds. */
export type PlanItem = {
  id: string; sku: string; project_id: string; project_name: string; drawing_id: string | null; drawing_no: string | null; rev_label: string | null;
  type_code: string | null; pieces: number; planned: number; remaining: number;
  hours: number; hours_known: boolean; volume_m3: number | null; steel_t: number | null;
  /** Why no piece of it can be planned yet; null = it can. */
  lock: string | null; lock_why: string | null;
};

export type PlanProject = { id: string; name: string; ref: string | null };

export type PlanBoard = {
  /** The tables are not there yet (migration 0283). */
  pending: boolean;
  moulds: PlanMould[];
  entries: PlanEntry[];
  items: PlanItem[];
  projects: PlanProject[];
  /** The calendar week shown: its first day (ISO date), and the working days (0 = Sunday) the board draws. */
  weekStart: string;
  workingDays: number[];
  canEdit: boolean;
  /** The production-order write to D365 is connected for this workspace. False = a release marks the pieces released and they wait. */
  ordersWired: boolean;
};

export const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5];
