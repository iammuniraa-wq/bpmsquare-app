export type Warehouse = {
  id: string; tenant_id: string; code: string; name: string; address: string | null; city: string | null; country: string | null;
  bins_enabled: boolean; allow_negative: boolean; receiving_bin_id: string | null; is_default: boolean;
  origin: "bpmsquare" | "erp"; status: "active" | "inactive"; custom_data: Record<string, unknown> | null;
};

export type BinKind = "storage" | "receiving" | "packing" | "quality" | "damaged";
export const BIN_KINDS: BinKind[] = ["storage", "receiving", "packing", "quality", "damaged"];

export type WarehouseBin = {
  id: string; warehouse_id: string; code: string; zone: string | null; kind: BinKind;
  pick_sequence: number; is_blocked: boolean; status: "active" | "inactive";
};

export type ProductUom = {
  id: string; product_id: string; uom: string; factor: number; barcode: string | null;
  for_purchase: boolean; for_sales: boolean; weight_kg: number | null;
};

export type Carrier = { id: string; name: string; code: string | null; tracking_url: string | null; phone: string | null; status: "active" | "inactive" };

export type JournalKind = "opening" | "scrap" | "work_order_issue" | "project_issue" | "other_receipt";
export type JournalStatus = "draft" | "posted" | "reversed" | "cancelled";
export type TransferStatus = "draft" | "in_transit" | "received" | "cancelled";
export type CountStatus = "draft" | "counting" | "review" | "posted" | "cancelled";

export const JOURNAL_KIND_LABEL: Record<JournalKind, string> = {
  opening: "Opening balance",
  scrap: "Scrap",
  work_order_issue: "Issue to work order",
  project_issue: "Issue to project",
  other_receipt: "Receipt without order",
};
export const JOURNAL_KINDS = Object.keys(JOURNAL_KIND_LABEL) as JournalKind[];

export const DOC_STATUS_LABEL: Record<string, string> = {
  draft: "Draft", posted: "Posted", reversed: "Reversed", cancelled: "Cancelled",
  in_transit: "In transit", received: "Received", counting: "Counting", review: "Review",
  expected: "Expected", released: "Released", picked: "Picked", packed: "Packed", shipped: "Shipped", delivered: "Delivered",
};
export const DOC_STATUS_TONE: Record<string, "blue" | "green" | "red" | "amber"> = {
  draft: "blue", posted: "green", reversed: "red", cancelled: "red",
  in_transit: "amber", received: "green", counting: "amber", review: "amber",
  expected: "blue", released: "amber", picked: "amber", packed: "amber", shipped: "green", delivered: "green",
};

export type ReceiptKind = "purchase" | "customer_return" | "other";
export type ReceiptStatus = "expected" | "draft" | "posted" | "reversed" | "cancelled";
export const RECEIPT_KIND_LABEL: Record<ReceiptKind, string> = { purchase: "Purchase", customer_return: "Customer return", other: "Without order" };
