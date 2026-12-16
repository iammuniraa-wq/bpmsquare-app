import type { PillarKey } from "@/lib/theme";
import type { RevisionStatus } from "./types";
import { listStatus, type FoStateRow } from "./foState";

// What D365 says about one drawing revision, in the words the project flow uses on every screen. PURE, client-safe.

export type FlowFoStatus = "none" | "sent" | "waiting" | "approved" | "final";
export const FLOW_FO_LABEL: Record<FlowFoStatus, string> = { none: "Not sent", sent: "Sent to D365", waiting: "Waiting in D365", approved: "Approved in D365", final: "Final in D365" };
export const FLOW_FO_TONE: Record<FlowFoStatus, PillarKey> = { none: "blue", sent: "amber", waiting: "amber", approved: "green", final: "green" };

export function foStatusOf(r: FoStateRow | null): FlowFoStatus {
  const s = listStatus(r);
  return s === "none" && r?.item_number ? "sent" : s;
}

/** Uploaded, Checked (its lines were read and looked at), In D365. */
export const FLOW_DRAWING_STAGES = ["Uploaded", "Checked", "In D365"] as const;
export const flowDrawingStage = (p: { checked: boolean; fo: FlowFoStatus }): { labels: string[]; current: number; allDone: boolean } =>
  ({ labels: [...FLOW_DRAWING_STAGES], current: p.fo !== "none" ? 2 : p.checked ? 1 : 0, allDone: p.fo === "final" });

/** Revisions without a release step: the newest is the current one, an older one was replaced. */
export const FLOW_REVISION_LABEL: Record<RevisionStatus, string> = { draft: "Current", in_review: "In review", released: "Released", superseded: "Replaced" };
