import type { ReadinessArea } from "../rules";
import type { ZatcaMessage } from "./types";

// ZATCA's rule codes in plain words, with the readiness area where the person fixes them (design 8.3). An unknown code
// shows ZATCA's own English message. Each text is held to the two-sentence, 160-character limit (messages.test.ts).

type Mapped = { text: string; area: ReadinessArea | "zatca" };

export const ZATCA_CODE_TEXT: Record<string, Mapped> = {
  "BR-KSA-08": { text: "The seller's registration number (CRN) is missing or not in the right form.", area: "seller" },
  "BR-KSA-09": { text: "The seller's address is incomplete.", area: "seller" },
  "BR-KSA-37": { text: "The seller's building number must be 4 digits.", area: "seller" },
  "BR-KSA-66": { text: "The seller's postal code must be 5 digits.", area: "seller" },
  "BR-KSA-39": { text: "The seller's VAT number must be 15 digits.", area: "seller" },
  "BR-KSA-40": { text: "The seller's VAT number must start and end with 3.", area: "seller" },
  "BR-KSA-42": { text: "The buyer's name is missing.", area: "buyer" },
  "BR-KSA-44": { text: "The buyer's VAT number must be 15 digits, starting and ending with 3.", area: "buyer" },
  "BR-KSA-63": { text: "The buyer's Saudi address is incomplete (street, building, postal code, city, district).", area: "buyer" },
  "BR-KSA-67": { text: "The buyer's postal code must be 5 digits.", area: "buyer" },
  "BR-KSA-15": { text: "A standard invoice needs a supply date.", area: "invoice" },
  "BR-KSA-17": { text: "A credit or debit note needs a reason.", area: "invoice" },
  "BR-KSA-56": { text: "A credit or debit note must name the invoice it corrects.", area: "invoice" },
  "BR-KSA-69": { text: "A zero-rated, exempt or out-of-scope line needs a VATEX reason code.", area: "lines" },
  "BR-KSA-98": { text: "A simplified invoice must be reported within 24 hours of issue.", area: "zatca" },
  "BR-CO-15": { text: "The invoice total with VAT does not add up. Save the lines again to refresh the totals.", area: "lines" },
  "BR-CO-17": { text: "VAT per rate does not equal the taxable amount times the rate. Check the line rates.", area: "lines" },
  "invalid-invoice-hash": { text: "The document did not match its fingerprint. Send it again; if it repeats, contact support.", area: "zatca" },
  "invoiceHash_QRCODE_INVALID": { text: "The QR code did not match the document. Send it again; if it repeats, contact support.", area: "zatca" },
  "INVOICE_SIGNATURE_VALUE_QRCODE_INVALID": { text: "The signature in the QR code did not match. Send it again; if it repeats, contact support.", area: "zatca" },
  "certificate-issuer-name": { text: "ZATCA did not recognise the signing certificate for this VAT number. Expected on Sandbox only.", area: "zatca" },
  "certificate-permissions": { text: "The seller's VAT number is not the one in the unit's certificate. On Sandbox use ZATCA's test number 399999999900003; otherwise connect the unit again.", area: "zatca" },
};

export type PlainReason = { code: string | null; text: string; area: ReadinessArea | "zatca"; original: string };

export function plainReason(m: ZatcaMessage): PlainReason {
  const known = m.code ? ZATCA_CODE_TEXT[m.code] : undefined;
  return { code: m.code, text: known?.text ?? (m.message || "ZATCA refused the document."), area: known?.area ?? "zatca", original: m.message };
}

export const plainReasons = (list: ZatcaMessage[] | null | undefined): PlainReason[] => (list ?? []).map(plainReason);
