import type { CheckOutcome, CheckStatus, Disposition, ItemKind, NcrStatus, QualityStage, RfiStatus, SampleStatus } from "./types";

// The words of the module, one meaning each. Tones are the status-pill families.

export type ToneKey = "blue" | "purple" | "teal" | "amber" | "red" | "green";

export const STAGE_LABEL: Record<QualityStage, string> = {
  material_in: "Material in", pre_pour: "Pre-pour", stressing: "Stressing", casting: "Casting", demould: "Demould",
  before_delivery: "Before delivery", at_site: "At site", other: "Other",
};

const GROUP_LABEL: Record<string, string> = { precast: "Precast", hollow_core: "Hollow core" };
/** A template's product group as read; a group the workspace typed itself is its own label. */
export const groupLabel = (value: string): string => GROUP_LABEL[value] ?? value;
/** What is stored for what was typed or picked. */
export const groupValue = (text: string): string => Object.keys(GROUP_LABEL).find((k) => GROUP_LABEL[k].toLowerCase() === text.toLowerCase()) ?? text;
export const PRODUCT_GROUPS = Object.values(GROUP_LABEL);

export const KIND_LABEL: Record<ItemKind, string> = {
  ok: "OK / Not OK", measure: "Measured", number: "Number", text: "Text", choice: "Choice", date: "Date", time: "Time", photo: "Photo",
};

export const STATUS_LABEL: Record<CheckStatus, string> = { draft: "Draft", in_review: "In review", done: "Done", cancelled: "Cancelled" };
export const OUTCOME_LABEL: Record<CheckOutcome, string> = { pass: "Passed", pass_comments: "Passed with comments", fail: "Failed" };

/** The one pill of a check: what it came to once submitted, else where it stands. */
export function checkPill(status: CheckStatus, outcome: CheckOutcome | null): { label: string; tone: ToneKey } {
  if (status === "cancelled") return { label: "Cancelled", tone: "purple" };
  if (status === "draft" || !outcome) return { label: "Draft", tone: "blue" };
  if (outcome === "fail") return { label: "Failed", tone: "red" };
  if (status === "in_review") return { label: "In review", tone: "amber" };
  return { label: OUTCOME_LABEL[outcome], tone: "green" };
}

export const RFI_LABEL: Record<RfiStatus, string> = { none: "No RFI", requested: "RFI sent", accepted: "RFI accepted", refused: "RFI refused" };
export const RFI_TONE: Record<RfiStatus, ToneKey> = { none: "blue", requested: "amber", accepted: "green", refused: "red" };

export const SAMPLE_LABEL: Record<SampleStatus, string> = { open: "Open", passed: "Passed", failed: "Failed", cancelled: "Cancelled" };
export const SAMPLE_TONE: Record<SampleStatus, ToneKey> = { open: "blue", passed: "green", failed: "red", cancelled: "purple" };

export const NCR_LABEL: Record<NcrStatus, string> = { open: "Open", in_approval: "In approval", closed: "Closed", cancelled: "Cancelled" };
export const NCR_TONE: Record<NcrStatus, ToneKey> = { open: "amber", in_approval: "blue", closed: "green", cancelled: "purple" };

export const DISPOSITION_LABEL: Record<Disposition, string> = { scrap: "Scrap", rework: "Rework", concession: "Use under concession", return: "Return" };

export const PIECE_STATE_LABEL = {
  not_checked: "Not checked", pre_pour_ok: "Pre-pour OK", cast: "Cast", demould_ok: "Demould OK",
  released: "Released", received: "Received on site", on_hold: "On hold", scrapped: "Scrapped",
} as const;
export const PIECE_STATE_TONE: Record<keyof typeof PIECE_STATE_LABEL, ToneKey> = {
  not_checked: "blue", pre_pour_ok: "blue", cast: "blue", demould_ok: "blue",
  released: "green", received: "green", on_hold: "red", scrapped: "red",
};
