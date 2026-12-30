import type { EinvoiceSeller, ReadinessIssue } from "../rules";
import { validateInvoiceForZatca } from "../validate";
import type { UnitRow } from "./types";

// What the screen may see of a unit, and the plain status it shows (design 8.1). Pure: no database, no secrets -- a
// UnitRow never carries them (the store reads secrets on their own path).

export type UnitChip = "Not connected" | "Testing" | "Live" | "Renew soon" | "Expired" | "Needs attention";
export const RENEW_SOON_DAYS = 30;
export const EXPIRY_ALERT_DAYS = [30, 14, 7, 0] as const;

export type UnitView = Pick<UnitRow, "id" | "seller_key" | "environment" | "is_current" | "status" | "step" | "invoice_types" | "location" | "industry"
  | "common_name" | "cert_serial" | "cert_issuer" | "cert_not_after" | "checks" | "last_error" | "last_ok_at" | "clearance_off_until" | "created_at" | "updated_at"> & {
  chip: UnitChip;
  daysLeft: number | null;
};

export function daysLeft(notAfter: string | null | undefined, now: Date = new Date()): number | null {
  if (!notAfter) return null;
  return Math.floor((new Date(notAfter).getTime() - now.getTime()) / 86_400_000);
}

export function unitChip(u: Pick<UnitRow, "status" | "environment" | "cert_not_after">, now: Date = new Date()): UnitChip {
  if (u.status === "error") return "Needs attention";
  if (u.status === "expired") return "Expired";
  if (u.status !== "active") return "Not connected";
  const d = daysLeft(u.cert_not_after, now);
  if (d != null && d < 0) return "Expired";
  if (d != null && d <= RENEW_SOON_DAYS) return "Renew soon";
  return u.environment === "production" ? "Live" : "Testing";
}

/** The unit as the client sees it: no CSR, no certificates' bodies, no chain hash, never a secret. */
export function unitView(u: UnitRow, now: Date = new Date()): UnitView {
  return {
    id: u.id, seller_key: u.seller_key, environment: u.environment, is_current: u.is_current, status: u.status, step: u.step,
    invoice_types: u.invoice_types, location: u.location, industry: u.industry, common_name: u.common_name, cert_serial: u.cert_serial,
    cert_issuer: u.cert_issuer, cert_not_after: u.cert_not_after, checks: u.checks ?? [], last_error: u.last_error, last_ok_at: u.last_ok_at,
    clearance_off_until: u.clearance_off_until, created_at: u.created_at, updated_at: u.updated_at,
    chip: unitChip(u, now), daysLeft: daysLeft(u.cert_not_after, now),
  };
}

/** Seller data missing for onboarding: the seller half of the invoice readiness rules, one home for the rule text. */
export function sellerIssues(seller: EinvoiceSeller): ReadinessIssue[] {
  const emptyBuyer = { name: null, name_ar: null, buyer_type: "individual" as const, vat_number: null, crn: null, address: { building_number: null, street: null, district: null, city: null, postal_code: null, country: null }, id_number: null, id_scheme: null };
  return validateInvoiceForZatca({ total: 0 }, [], seller, emptyBuyer, { docType: "simplified", draft: true }).filter((i) => i.area === "seller");
}

/** Which expiry alert is due now (30, 14, 7, 0 days), or null when none is new since the last one sent. */
export function dueExpiryAlert(days: number | null, lastAlerted: number | null): number | null {
  if (days == null) return null;
  const due = EXPIRY_ALERT_DAYS.filter((d) => days <= d);
  if (due.length === 0) return null;
  const level = Math.min(...due);
  return lastAlerted != null && lastAlerted <= level ? null : level;
}
