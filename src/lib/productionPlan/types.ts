// Production plan: shapes shared by the server loaders, the pure planners and the screens. Client-safe (no server imports).
// Design: production plan v2 (moulds, not hours). A precast mould takes casts_per_day castings a day; a hollow-core line is filled by length and holds
// one thickness and one strand pattern a day.

export const PLAN_STATUSES = ["planned", "released", "cast", "repair"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = { planned: "Planned", released: "Released to D365", cast: "Cast", repair: "Repair" };

/** Where a release stands: waiting = queued, the D365 production-order write is not wired yet; created = D365 made the order; failed = D365 refused it. */
export type ErpState = "waiting" | "created" | "failed";

export type BoardKind = "precast" | "hollow_core";
export const BOARD_LABEL: Record<BoardKind, string> = { precast: "Precast", hollow_core: "Hollow core" };

export type PlanMould = {
  id: string; name: string; kind: string; accepts: string[]; capacity_hours: number; erp_id: string | null; sort_order: number; active: boolean;
  /** The D365 bay (resource group) of the mould; erp_id is its D365 table (resource). Null until 0288 is applied. */
  erp_bay?: string | null;
  board: BoardKind;
  /** Mould B of casting table 14 = 14 and "B". Null on a mould that is not on a numbered table. */
  table_no: number | null; slot: string | null; bay: string | null;
  casts_per_day: number;
  /** Usable length of a hollow-core line. */
  length_m: number | null;
  down_from: string | null; down_to: string | null; down_note: string | null;
};

/** A rectangle cut out of a panel, in millimetres from its bottom left corner. y = 0 is a door (open at the bottom). */
export type Opening = { x: number; y: number; w: number; h: number };

/** What one piece looks like. Null = nobody has said. A hollow-core slab uses width_mm as its LENGTH along the line; height_mm is its width (1200). */
export type PieceShape = { width_mm: number | null; height_mm: number | null; thickness_mm: number | null; openings: Opening[] | null; strands: number | null };
export type DetailField = keyof PieceShape | "side" | "board" | "group_key";
export type DetailSource = "drawing" | "ai" | "user";

export type PlanEntry = {
  id: string; project_id: string; element_item_id: string; piece_no: number; mould_id: string; plan_date: string;
  hours: number; volume_m3: number | null; steel_t: number | null; status: PlanStatus;
  erp_state: ErpState | null; erp_order_ref: string | null; erp_error: string | null;
  slot_no: number | null; length_m: number | null; thickness_mm: number | null; strands: number | null; cast_at: string | null; source: "user" | "suggested" | "excel";
  /** The element number and the drawing, for the label (read with the entry, never stored on it). */
  sku: string; drawing_no: string | null;
};

/** One finished item of a project. A piece of it is what one place on the board holds. */
export type PlanItem = {
  id: string; sku: string; project_id: string; project_name: string; drawing_id: string | null; drawing_no: string | null; rev_label: string | null;
  type_code: string | null; type_name: string | null; pieces: number; planned: number; remaining: number;
  hours: number; hours_known: boolean; volume_m3: number | null; steel_t: number | null;
  /** Why no piece of it can be planned yet; null = it can. */
  lock: string | null; lock_why: string | null;
  board: BoardKind; shape: PieceShape; sources: Partial<Record<DetailField, DetailSource>>;
  building: string | null; level: string | null; side: string | null; need_by: string | null; group_key: string | null;
  /** One letter per piece, piece 1 first: "." not planned, "p" planned, "r" released, "c" cast, "x" repair. */
  states: string;
};

export type PlanProject = { id: string; name: string; ref: string | null };
export type SiteNeed = { project_id: string; building: string; side: string; need_by: string };

/** Workspace settings of the module: tenants.config.production_plan, over the extension's defaults. */
export type PlanSettings = { workingDays: number[]; closedDays: string[]; hollowCoreTypes: string[] };

/** Weeks the board loads at once. */
export const WINDOW_WEEKS = 3;

export type PlanBoard = {
  /** The tables are not there yet (0283 or 0286). */
  pending: boolean;
  moulds: PlanMould[];
  /** Pieces placed inside `days` (first to last). */
  entries: PlanEntry[];
  /** Every item of the open projects, planned out or not: the building and the progress figures need the finished ones too. */
  items: PlanItem[];
  projects: PlanProject[];
  needs: SiteNeed[];
  settings: PlanSettings;
  today: string;
  /** First day of the first week shown, and the working days of the WINDOW_WEEKS weeks from it, in date order. */
  weekStart: string;
  weeks: string[][];
  canEdit: boolean;
  isAdmin: boolean;
  /** The production-order write to D365 is connected for this workspace. False = a release marks the pieces released and they wait. */
  ordersWired: boolean;
  /** This workspace can use the AI in the Ask bar and the drawing reader. */
  aiReady: boolean;
  /** Changes whenever a piece, a mould, a need or an item's details change. The screen asks for it now and then, and loads the board again when it differs. */
  stamp?: string | null;
};

/** A place the planner proposes. Nothing is stored until a person accepts it. `entry_id` = an existing piece that moves. */
export type Suggestion = { key: string; element_item_id: string; mould_id: string; plan_date: string; group: string; group_label: string; why: string; entry_id?: string };

/** One write to the board. */
export type PlaceRequest = { element_item_id: string; mould_id: string; plan_date: string };
export type PlaceResult = { placed: PlanEntry[]; refused: { index: number; sku: string; why: string }[] };

/** What the Ask bar understood. The screen acts on it with the same pure planners a person's press uses; nothing here writes. */
export type AskAction =
  | { kind: "open"; view: PlanView; board?: BoardKind }
  | { kind: "filter"; project_id?: string | null; thickness_mm?: number | null }
  | { kind: "plan"; project_id?: string | null; building?: string | null; side?: string | null; thickness_mm?: number | null; casting_days?: number | null; need_by?: string | null }
  | { kind: "fill_lines"; day?: string | null }
  | { kind: "mould_down"; mould_id: string; from: string; to?: string | null }
  | { kind: "find"; element_item_id: string }
  /** One piece per place. `entry_id` = the planned piece that moves (then there is one place). */
  | { kind: "place"; element_item_id: string; places: { mould_id: string; day: string }[]; entry_id?: string }
  | { kind: "todo"; board: BoardKind; project_id?: string }
  | { kind: "answer" };
export type AskAnswer = { say: string; action: AskAction };

export const PLAN_VIEWS = ["plan", "dashboard", "need", "group"] as const;
export type PlanView = (typeof PLAN_VIEWS)[number];
export const PLAN_VIEW_LABEL: Record<PlanView, string> = { plan: "Plan", dashboard: "Dashboard", need: "Need", group: "Group" };

export const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5];
