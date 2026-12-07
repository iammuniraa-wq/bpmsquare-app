// D365 insights: the shapes the dashboard blocks and Talk to data read. Plain data, no server imports.

import type { ConnState } from "@/lib/projectFinance/types";
import type { StatusBar } from "./aggregate";

export type { ConnState };

export type EiLateRow = { orderRef: string; projectId: string | null; projectLabel: string; item: string | null; due: string; daysLate: number; status: string | null };
export type EiProgressRow = { id: string; label: string; requested: number; withOrder: number; ended: number };
/** What one project shows when the home is filtered to it: its own status split, due weeks, late count and oldest late orders. */
export type EiProjectDetail = {
  statuses: StatusBar[];
  orders: number;
  open: number;
  ended: number;
  late: number;
  lateRows: EiLateRow[];
  /** Open orders falling due in each of the eight weeks (same weeks as EiData.weeks). */
  dueWeeks: number[];
};
export type EiProjectOrders = { id: string; label: string; open: number; late: number; ended: number };
export type EiWeek = { start: string; requirements: number; orders: number };
export type EiSnapshotRow = { id: string; ref: string | null; name: string; label: string; customer: string | null; contract: string | null; requirements: number; orders: number; endedShare: number | null; trend: number | null };

/** What the dashboard blocks draw. `state` is the one vocabulary of the cost screens: live, stale, not connected, nothing posted, failed. */
export type EiData = {
  status: "ok";
  state: ConnState;
  /** The last good read (ISO), null while nothing has been read. */
  asOf: string | null;
  /** A demo workspace shows a seeded snapshot and labels it so. */
  sample: boolean;
  /** The read stopped at its row limit: the figures are of the rows kept. */
  truncated: boolean;
  isAdmin: boolean;
  statuses: StatusBar[];
  totalOrders: number;
  late: { count: number; rows: EiLateRow[] };
  progress: EiProgressRow[];
  byProject: EiProjectOrders[];
  weeks: EiWeek[];
  snapshot: EiSnapshotRow[];
  /** Per linked project (by contract project id), for the home's project filter. */
  perProject: Record<string, EiProjectDetail>;
};

/** `null`: the module is off, or this person may not open Contract projects: nothing is drawn. */
export type ErpInsightsAnalytics = EiData | null;

export const EI_BLOCK_IDS = ["ei_status", "ei_late", "ei_progress", "ei_by_project", "ei_due_weeks", "ei_snapshot"] as const;
export type EiBlockId = (typeof EI_BLOCK_IDS)[number];
export const isEiBlockId = (id: string): id is EiBlockId => (EI_BLOCK_IDS as readonly string[]).includes(id);
