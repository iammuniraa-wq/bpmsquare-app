import { randomUUID } from "node:crypto";
import type { EinvoiceBuyer, EinvoiceSeller } from "../rules";
import { FIRST_PREVIOUS_HASH } from "./hash";
import { signInvoice, type SignedDocument } from "./sign";
import { BUILDER_VERSION, type ZatcaSnapshot } from "./xml";

// The six documents of the compliance checks (design 3.3): invoice, credit note and debit note on each path. Built from the
// unit's own seller data so the VAT number matches the CSR [DPM 2.3.9]; the buyer is ZATCA's sample buyer.

export const SAMPLE_BUYER: EinvoiceBuyer = {
  name: "Fatoora Samples LTD",
  name_ar: "شركة نماذج فاتورة المحدودة",
  buyer_type: "business",
  vat_number: "399999999800003",
  crn: null,
  address: { building_number: "1111", street: "Salah Al-Din", district: "Al-Murooj", city: "Riyadh", postal_code: "12222", country: "SA" },
  id_number: null,
  id_scheme: null,
};

const LINES = [
  { description: "Book", uom: "PCE", qty: 33, rate: 3, amount: 99, vat_category: "S" as const, vat_rate: 15 },
  { description: "Pen", uom: "PCE", qty: 3, rate: 34, amount: 102, vat_category: "S" as const, vat_rate: 15 },
];

export type SampleKind = "standard" | "standard_credit" | "standard_debit" | "simplified" | "simplified_credit" | "simplified_debit";
export const SAMPLE_KINDS: SampleKind[] = ["standard", "standard_credit", "standard_debit", "simplified", "simplified_credit", "simplified_debit"];

/** One sample snapshot; `icv` and `previousHash` are set by signChain. */
export function sampleSnapshot(kind: SampleKind, seller: EinvoiceSeller, issuedAt: Date, n: number): ZatcaSnapshot {
  const path = kind.startsWith("standard") ? "standard" : "simplified";
  const docType = kind.endsWith("_credit") ? "credit_note" : kind.endsWith("_debit") ? "debit_note" : path;
  const isNote = docType === "credit_note" || docType === "debit_note";
  return {
    builderVersion: BUILDER_VERSION,
    ref: `CMP-${String(n).padStart(4, "0")}`,
    uuid: randomUUID(),
    issuedAt: issuedAt.toISOString(),
    docType,
    path,
    icv: 1,
    previousHash: FIRST_PREVIOUS_HASH,
    supplyDate: path === "standard" ? new Date(issuedAt.getTime() + 3 * 3600_000).toISOString().slice(0, 10) : null,
    originalRef: isNote ? "CMP-0001" : null,
    reason: isNote ? (docType === "credit_note" ? "Returned items" : "Price adjustment") : null,
    seller,
    buyer: path === "standard" ? SAMPLE_BUYER : null,
    discount: { discount_type: "pct", discount_pct: 0 },
    lines: LINES.map((l) => ({ ...l })),
  };
}

/**
 * Signs snapshots in order as one chain: each gets the next counter and the previous document's hash. The chain head is
 * returned so a caller can continue it. (The database-backed chain with compare-and-append is S4.)
 */
export function signChain(
  snapshots: ZatcaSnapshot[],
  unit: { privateKeyPem: string; certificate: string | Buffer },
  head: { lastIcv: number; lastHash: string | null },
  signingTime: Date,
): { documents: (SignedDocument & { snapshot: ZatcaSnapshot })[]; head: { lastIcv: number; lastHash: string } } {
  let icv = head.lastIcv;
  let pih = head.lastHash ?? FIRST_PREVIOUS_HASH;
  const documents = snapshots.map((s) => {
    icv += 1;
    const snapshot = { ...s, icv, previousHash: pih };
    const signed = signInvoice({ snapshot, privateKeyPem: unit.privateKeyPem, certificate: unit.certificate, signingTime });
    pih = signed.invoiceHash;
    return { ...signed, snapshot };
  });
  return { documents, head: { lastIcv: icv, lastHash: pih } };
}
