// The movement codes of docs/design/logistics.md section 4. movementTypes.test.ts holds them equal to the check constraint
// in 0297 and the direction / valuation lists inside lg_post.

export type MovementType =
  | "OPEN" | "RCV_PO" | "RCV_OTHER" | "RET_CUST" | "ISS_DLV" | "ISS_WO" | "ISS_PRJ" | "RET_SUPP" | "SCRAP"
  | "CNT_GAIN" | "CNT_LOSS" | "TRF_OUT" | "TRF_IN" | "STS_OUT" | "STS_IN";

export const MOVEMENT_TYPES: Record<MovementType, { label: string; direction: 1 | -1; valued: boolean }> = {
  OPEN: { label: "Opening balance", direction: 1, valued: true },
  RCV_PO: { label: "Receipt from purchase order", direction: 1, valued: true },
  RCV_OTHER: { label: "Receipt without order", direction: 1, valued: true },
  RET_CUST: { label: "Return from customer", direction: 1, valued: true },
  ISS_DLV: { label: "Issue for delivery", direction: -1, valued: true },
  ISS_WO: { label: "Issue to work order", direction: -1, valued: true },
  ISS_PRJ: { label: "Issue to project", direction: -1, valued: true },
  RET_SUPP: { label: "Return to supplier", direction: -1, valued: true },
  SCRAP: { label: "Scrap", direction: -1, valued: true },
  CNT_GAIN: { label: "Count difference, more found", direction: 1, valued: true },
  CNT_LOSS: { label: "Count difference, less found", direction: -1, valued: true },
  TRF_OUT: { label: "Transfer out", direction: -1, valued: false },
  TRF_IN: { label: "Transfer in", direction: 1, valued: false },
  STS_OUT: { label: "Status change, out", direction: -1, valued: false },
  STS_IN: { label: "Status change, in", direction: 1, valued: false },
};

export function movementLabel(code: string, isReversal = false): string {
  const label = MOVEMENT_TYPES[code as MovementType]?.label ?? code;
  return isReversal ? `Reversal: ${label}` : label;
}
