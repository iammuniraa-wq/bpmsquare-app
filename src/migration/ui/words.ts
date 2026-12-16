// The words and number formats every Migration screen uses, so the same thing is called the same everywhere.
// Vocabulary: old system, new system, company, records, ready, waiting, loaded, test run, final load, totals, sign off.
import { createElement, type ReactElement } from "react";
import type {
  AccessMode, CompanyMode, GroupId, ListId, ProjectStage, ProjectView, RecordState, RunKind, RunStatus, RunView, SourceType, SystemRole, SystemStatus,
} from "../contract";
import { SOURCE_INFO, TARGET_INFO } from "../contract";
import s from "./migration.module.css";

/** Colour by role: neutral (nothing to say), info (in progress), ok, warn (waiting for someone), bad. */
export type Tone = "neutral" | "info" | "ok" | "warn" | "bad";

/** The one status chip of the product (a dot and a label), in the colour of its role. */
export function pill(label: string, tone: Tone = "neutral"): ReactElement {
  return createElement("span", { className: `${s.pill} ${s[`tone_${tone}`]}` }, label);
}

export const STAGE: Record<ProjectStage, { label: string; tone: Tone }> = {
  setup: { label: "Set-up", tone: "neutral" },
  testing: { label: "Testing", tone: "info" },
  signed_off: { label: "Signed off", tone: "ok" },
  live: { label: "Finished", tone: "ok" },
  cleared: { label: "Cleared", tone: "neutral" },
};

export const COMPANY_MODE: Record<CompanyMode, { label: string; pick: string; tone: Tone }> = {
  as_is: { label: "As is", pick: "As is", tone: "neutral" },
  change: { label: "With changes", pick: "With changes", tone: "info" },
  merge: { label: "Merge", pick: "Merge", tone: "warn" },
  skip: { label: "Not moved", pick: "Do not move", tone: "neutral" },
};

export const GROUP_LABEL: Record<GroupId, string> = { setup: "Set-up", master: "Master data", documents: "Open documents", balances: "Opening balances" };
export const GROUP_ORDER: GroupId[] = ["setup", "master", "documents", "balances"];

export const RECORD_STATE: Record<RecordState, { label: string; tone: Tone }> = {
  read: { label: "Not checked", tone: "neutral" },
  ready: { label: "Ready", tone: "ok" },
  waiting: { label: "Waiting", tone: "warn" },
  loaded: { label: "Loaded", tone: "ok" },
  failed: { label: "Not loaded", tone: "bad" },
  skipped: { label: "Not moved", tone: "neutral" },
};

export const RUN_STATUS: Record<RunStatus, { label: string; tone: Tone }> = {
  running: { label: "Running", tone: "info" },
  done: { label: "Complete", tone: "ok" },
  gaps: { label: "With gaps", tone: "warn" },
  failed: { label: "Failed", tone: "bad" },
  stopped: { label: "Stopped", tone: "neutral" },
};
export const RUN_KIND: Record<RunKind, string> = { test: "Test run", final: "Final load" };
/** "Test run 2", "Final load". */
export const runName = (r: Pick<RunView, "kind" | "no">): string => (r.kind === "final" ? "Final load" : `Test run ${r.no}`);

export const ROLE_LABEL: Record<SystemRole, string> = { source: "Old system", target_test: "New system, test", target_live: "New system, production" };
export const ACCESS: Record<AccessMode, { label: string; note: string }> = {
  bridge: { label: "Bridge on your server", note: "A small read-only program. Nothing is opened to the internet." },
  online: { label: "Online sign-in", note: "Connect with a Microsoft app registration." },
  files: { label: "Upload files", note: "Use our templates or your own columns." },
};
export const LIST_LABEL: Record<ListId, string> = {
  currency: "Currency", country: "Country", unit: "Unit", payment_terms: "Payment terms", customer_group: "Customer group", vendor_group: "Vendor group",
  item_group: "Item group", warehouse: "Warehouse", tax_group: "Tax group", item_tax_group: "Item tax group", main_account: "Main account",
  dimension_name: "Dimension", dimension_value: "Dimension value",
};

export const sourceLabel = (t: SourceType): string => SOURCE_INFO[t].label;
/** A source product that is also a target keeps the target's name, so "Business Central online" reads "Business Central" as the new system. */
export const productLabel = (t: SourceType, role: SystemRole): string => (role !== "source" && (t === "fo" || t === "bc") ? TARGET_INFO[t].label : SOURCE_INFO[t].label);

const NF0 = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const NF2 = new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num = (n: number | null | undefined): string => (n === null || n === undefined ? "–" : NF0.format(n));
export const money = (n: number | null | undefined): string => (n === null || n === undefined ? "Not read" : NF2.format(n));
/** A count that reads "–" for zero, as the tables show it. */
export const dash = (n: number): string => (n ? NF0.format(n) : "–");
export const plural = (n: number, one: string, many = `${one}s`): string => `${NF0.format(n)} ${n === 1 ? one : many}`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number): string => String(n).padStart(2, "0");
/** "9 Dec, 21:40" in the reader's own time. */
export function when(iso: string | null | undefined): string {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "–";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}
/** "38 min", "2 h 05 min", "under a minute". */
export function duration(from: string, to: string | null): string {
  if (!to) return "–";
  const min = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60000);
  if (!Number.isFinite(min) || min < 0) return "–";
  if (min < 1) return "Under a minute";
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${two(min % 60)} min`;
}

/** The chip under "Old system" / "New system" on the Overview. */
export function systemChip(view: ProjectView, side: "old" | "new"): { label: string; tone: Tone } {
  const stage = view.project.stage;
  if (stage === "cleared") return { label: "Cleared", tone: "neutral" };
  const status = (role: SystemRole): SystemStatus | null => view.systems.find((x) => x.role === role)?.status ?? null;
  if (side === "old") {
    if (view.project.access === "files") return view.objects.some((o) => o.total > 0) ? { label: "Files uploaded", tone: "ok" } : { label: "No files yet", tone: "warn" };
    if (view.project.access === "bridge") return view.bridge?.connected ? { label: "Bridge connected", tone: "ok" } : { label: "Bridge not connected", tone: "warn" };
    const st = status("source");
    return st === "ok" ? { label: "Connected", tone: "ok" } : st === "failed" ? { label: "Connection failed", tone: "bad" } : { label: "Not connected", tone: "warn" };
  }
  if (stage === "live") return { label: "Live", tone: "ok" };
  const test = status("target_test");
  if (stage === "signed_off" && status("target_live") === "ok") return { label: "Production connected", tone: "ok" };
  return test === "ok" ? { label: "Test system connected", tone: "ok" } : test === "failed" ? { label: "Connection failed", tone: "bad" } : { label: "Not connected", tone: "warn" };
}

/** Records of the whole project: everything read, and what is ready (loaded counts as ready). */
export function recordTotals(view: Pick<ProjectView, "objects">): { total: number; ready: number; waiting: number } {
  let total = 0, ready = 0, waiting = 0;
  for (const o of view.objects) {
    if (!o.included) continue;
    total += o.total; ready += o.ready + o.loaded; waiting += o.waiting;
  }
  return { total, ready, waiting };
}
