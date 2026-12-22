// Finance & Operations purchase orders (PurchaseOrderHeadersV2 / PurchaseOrderLinesV2) to BPMSquare rows. Pure.

import type { PurchaseOrderStatus } from "@/lib/types";

export const PO_HEADER_SET = "PurchaseOrderHeadersV2";
export const PO_LINE_SET = "PurchaseOrderLinesV2";

export const PO_HEADER_REQUIRED = ["PurchaseOrderNumber", "OrderVendorAccountNumber"];
export const PO_HEADER_OPTIONAL = [
  "AccountingDate", "OrderCreatedDateTime", "RequestedDeliveryDate", "DeliveryTermsId", "PaymentTermsName", "CurrencyCode",
  "PurchaseOrderStatus", "DocumentApprovalStatus", "PurchaseOrderName",
];
export const PO_LINE_REQUIRED = ["PurchaseOrderNumber", "LineNumber"];
export const PO_LINE_OPTIONAL = [
  "ItemNumber", "LineDescription", "ProductName", "OrderedPurchaseQuantity", "PurchaseUnitSymbol", "PurchasePrice",
  "PurchasePriceQuantity", "LineAmount", "LineDiscountAmount", "PurchaseOrderLineStatus",
];

type Row = Record<string, unknown>;

/** Where F&O keeps the text of a delivery or payment terms code; the first entity set the environment answers is used. */
export const TERM_SETS = { delivery: ["DeliveryTerms", "DeliveryTermsEntities"], payment: ["PaymentTerms", "PaymentTermsEntities"] } as const;

/** The description of a terms code ("45D" -> "Net 45 Days") among the rows of a terms entity, or null. */
export function termDescription(rows: Row[], code: string): string | null {
  const want = code.trim().toLowerCase();
  if (!want) return null;
  for (const row of rows) {
    const keys = Object.keys(row);
    const isCode = keys.some((k) => !/desc/i.test(k) && typeof row[k] === "string" && (row[k] as string).trim().toLowerCase() === want);
    if (!isCode) continue;
    const descKey = keys.find((k) => /^description$/i.test(k)) ?? keys.find((k) => /description/i.test(k) && !/language|translat/i.test(k) && typeof row[k] === "string" && (row[k] as string).trim());
    const text = descKey ? str(row[descKey], 200) : null;
    return text && text.toLowerCase() !== want ? text : null;
  }
  return null;
}

const MAX_MONEY = 9_999_999_999.99;

const str = (v: unknown, max: number): string | null => {
  const s = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
  return s ? s.slice(0, max) : null;
};
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** F&O writes an empty date as 1900-01-01. */
export function foDate(v: unknown): string | null {
  const d = typeof v === "string" ? v.slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d > "1900-01-01" ? d : null;
}

export function foPoStatus(row: Row): PurchaseOrderStatus {
  const order = String(row.PurchaseOrderStatus ?? "").toLowerCase();
  const approval = String(row.DocumentApprovalStatus ?? "").toLowerCase();
  if (/^cancel/.test(order) || /^cancel/.test(approval)) return "cancelled";
  return order === "received" || order === "invoiced" ? "received" : "sent";
}

export type MappedHeader = {
  number: string;
  vendor: string | null;
  values: {
    status: PurchaseOrderStatus;
    order_date: string | null;
    expected_date: string | null;
    delivery_terms: string | null;
    payment_terms: string | null;
    currency: string | null;
  };
};

export function mapPoHeader(row: Row): MappedHeader | null {
  const number = str(row.PurchaseOrderNumber, 60);
  if (!number) return null;
  const currency = str(row.CurrencyCode, 3)?.toUpperCase() ?? null;
  return {
    number,
    vendor: str(row.OrderVendorAccountNumber, 100),
    values: {
      status: foPoStatus(row),
      order_date: foDate(row.AccountingDate) ?? foDate(row.OrderCreatedDateTime),
      expected_date: foDate(row.RequestedDeliveryDate),
      delivery_terms: str(row.DeliveryTermsId, 200),
      payment_terms: str(row.PaymentTermsName, 200),
      currency,
    },
  };
}

export type MappedLine = {
  sl_no: number;
  item_code: string | null;
  description: string;
  uom: string | null;
  qty_ordered: number;
  qty_received: number;
  rate: number;
  amount: number;
  discount: number | null;
};

/** null = the line is cancelled in the ERP, or its figures cannot be held. */
export function mapPoLine(row: Row, index: number): MappedLine | null {
  const lineStatus = String(row.PurchaseOrderLineStatus ?? "").toLowerCase();
  if (/^cancel/.test(lineStatus)) return null;
  const qty = money(num(row.OrderedPurchaseQuantity));
  const per = num(row.PurchasePriceQuantity) > 0 ? num(row.PurchasePriceQuantity) : 1;
  const rate = money(num(row.PurchasePrice) / per);
  const discount = num(row.LineDiscountAmount);
  const given = row.LineAmount === null || row.LineAmount === undefined || row.LineAmount === "" ? null : num(row.LineAmount);
  const amount = money(given ?? (qty * num(row.PurchasePrice)) / per - discount);
  if ([qty, rate, amount].some((n) => Math.abs(n) > MAX_MONEY)) return null;
  const item = str(row.ItemNumber, 100);
  return {
    sl_no: Math.round(num(row.LineNumber)) || index + 1,
    item_code: item,
    description: str(row.LineDescription, 2000) ?? str(row.ProductName, 2000) ?? item ?? "Item",
    uom: str(row.PurchaseUnitSymbol, 30),
    qty_ordered: qty,
    qty_received: lineStatus === "received" || lineStatus === "invoiced" ? qty : 0,
    rate,
    amount,
    discount: discount ? money(discount) : null,
  };
}

export function mapPoLines(rows: Row[]): MappedLine[] {
  return rows.map(mapPoLine).filter((l): l is MappedLine => l !== null).sort((a, b) => a.sl_no - b.sl_no);
}

export const poTotal = (lines: MappedLine[]) => money(lines.reduce((s, l) => s + l.amount, 0));

export const PO_NUMBER_RE = /^[A-Za-z0-9\-_/]{1,40}$/;
