import type { EinvoiceDocType } from "../rules";
import type { UnitInvoiceTypes } from "./csr";
import type { ZatcaEnvironment } from "./env";
import type { ZatcaSnapshot } from "./xml";

// The shapes the ZATCA code passes around, and the store it reads and writes through. The store keeps the logic free of
// Supabase and of sealing: the server store (supabaseStore.ts) seals and unseals, the memory store (memoryStore.ts) is
// what the tests and the sandbox end-to-end run use. The logic never sees a sealed value.

export const UNIT_STATUSES = ["draft", "compliance", "active", "error", "expired", "disconnected"] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];
export const UNIT_STEPS = ["csr", "ccsid", "checks", "pcsid", "done"] as const;
export type UnitStep = (typeof UNIT_STEPS)[number];

export const DOCUMENT_STATUSES = ["prepared", "submitted", "cleared", "reported", "rejected", "failed"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
/** An invoice with one of these is locked (design 9.1): its content and lines cannot change. */
export const LOCKED_STATUSES: readonly DocumentStatus[] = ["prepared", "submitted", "cleared", "reported", "failed"];
export const isLockedStatus = (s: string | null | undefined): boolean => !!s && (LOCKED_STATUSES as readonly string[]).includes(s);

export type ZatcaMessage = { type?: string; code: string | null; category?: string | null; message: string; status?: string };

export type ComplianceCheck = { kind: string; passed: boolean; status: string | null; warnings: ZatcaMessage[]; errors: ZatcaMessage[] };

/** A unit row without its secrets: what every reader may see. */
export type UnitRow = {
  id: string;
  tenant_id: string;
  seller_key: string;
  environment: ZatcaEnvironment;
  is_current: boolean;
  status: UnitStatus;
  step: UnitStep;
  common_name: string | null;
  egs_serial: string | null;
  invoice_types: UnitInvoiceTypes | null;
  location: string | null;
  industry: string | null;
  vat_number: string | null;
  csr_pem: string | null;
  compliance_request_id: string | null;
  compliance_cert_pem: string | null;
  certificate_pem: string | null;
  cert_serial: string | null;
  cert_issuer: string | null;
  cert_not_after: string | null;
  chain_hash: string | null;
  clearance_off_until: string | null;
  checks: ComplianceCheck[];
  last_error: string | null;
  last_ok_at: string | null;
  expiry_alerted: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** The unit's secrets, unsealed. Only onboarding and signing ever hold this object. */
export type UnitSecrets = {
  privateKeyPem?: string;
  complianceToken?: string;
  complianceSecret?: string;
  productionToken?: string;
  productionSecret?: string;
};

export type UnitPatch = Partial<Omit<UnitRow, "id" | "tenant_id" | "created_at">>;

export type DocumentRow = {
  id: string;
  tenant_id: string;
  invoice_id: string;
  unit_id: string;
  environment: ZatcaEnvironment;
  doc_type: EinvoiceDocType;
  flow: "clearance" | "reporting";
  uuid: string;
  icv: number;
  pih: string;
  invoice_hash: string;
  xml_signed: string;
  xml_cleared: string | null;
  qr: string | null;
  snapshot: ZatcaSnapshot | Record<string, unknown>;
  status: DocumentStatus;
  http_status: number | null;
  zatca_status: string | null;
  warnings: ZatcaMessage[];
  errors: ZatcaMessage[];
  attempts: number;
  next_attempt_at: string | null;
  claimed_at: string | null;
  deadline_at: string | null;
  deadline_alerted: boolean;
  submitted_at: string | null;
  accepted_at: string | null;
  superseded_by: string | null;
  created_at: string;
  updated_at: string;
};

/** What a new document carries into the chain (einvoice_append_document's p_doc). */
export type NewDocument = {
  uuid: string;
  icv: number;
  pih: string;
  invoice_hash: string;
  xml_signed: string;
  qr: string;
  snapshot: ZatcaSnapshot;
  doc_type: EinvoiceDocType;
  flow: "clearance" | "reporting";
  deadline_at: string | null;
};

export type StatusFields = Partial<Pick<DocumentRow, "http_status" | "zatca_status" | "warnings" | "errors" | "xml_cleared" | "qr" | "attempts" | "next_attempt_at" | "submitted_at" | "accepted_at">>;

/** Raised by store.append when another invoice took the next counter first (SQL 40001). */
export class ChainConflict extends Error {}
/** The migration is not applied yet. */
export class ZatcaPending extends Error {}

/** One logged call (integration_messages): never a key, a secret, an Authorization header or an OTP. */
export type CallLog = {
  op: string;
  status: "ok" | "failed" | "pending";
  httpStatus: number | null;
  durationMs: number;
  error?: string | null;
  invoiceId?: string | null;
  refLabel?: string | null;
  summary?: Record<string, unknown>;
};

export interface ZatcaStore {
  getUnit(unitId: string): Promise<UnitRow | null>;
  getSecrets(unitId: string): Promise<UnitSecrets>;
  updateUnit(unitId: string, patch: UnitPatch, secrets?: UnitSecrets): Promise<void>;
  /** The seller's counter (einvoice_counters.last_seq) and the unit's chain head. */
  readHead(unit: UnitRow): Promise<{ lastSeq: number; chainHash: string | null }>;
  /** Compare-and-append (einvoice_append_document). Throws ChainConflict when the head moved. */
  append(unit: UnitRow, invoiceId: string, expectedLastSeq: number, doc: NewDocument): Promise<{ id: string; icv: number; existing: boolean }>;
  getDocument(documentId: string): Promise<DocumentRow | null>;
  /** prepared (or a stale submitted claim) -> submitted. False when someone else holds it. */
  claim(documentId: string, staleBefore: Date): Promise<boolean>;
  setStatus(documentId: string, status: DocumentStatus, fields: StatusFields): Promise<void>;
  log(entry: CallLog): Promise<void>;
}
