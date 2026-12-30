import { randomUUID } from "node:crypto";
import { FIRST_PREVIOUS_HASH } from "./hash";
import type { ZatcaEnvironment } from "./env";
import type { UnitInvoiceTypes } from "./csr";
import { ChainConflict, type CallLog, type DocumentRow, type DocumentStatus, type NewDocument, type StatusFields, type UnitPatch, type UnitRow, type UnitSecrets, type ZatcaStore } from "./types";

// An in-memory ZatcaStore with the same rules as the SQL functions of 0295 (compare-and-append, idempotent re-append,
// superseded_by, the invoice copy of the status). Used by the unit tests and by the sandbox end-to-end run, which talks
// to ZATCA through the real onboarding and submission code but keeps its records here instead of in a database.

export type MemoryInvoice = { id: string; einvoice_status: DocumentStatus | null; einvoice_document_id: string | null; einvoice_seq: number | null };

export class MemoryStore implements ZatcaStore {
  units = new Map<string, UnitRow>();
  secrets = new Map<string, UnitSecrets>();
  documents = new Map<string, DocumentRow>();
  invoices = new Map<string, MemoryInvoice>();
  counters = new Map<string, number>();
  logs: CallLog[] = [];

  constructor(readonly tenantId = randomUUID()) {}

  addUnit(a: { sellerKey: string; environment: ZatcaEnvironment; invoiceTypes?: UnitInvoiceTypes }): UnitRow {
    const now = new Date().toISOString();
    const unit: UnitRow = {
      id: randomUUID(), tenant_id: this.tenantId, seller_key: a.sellerKey, environment: a.environment, is_current: true, status: "draft", step: "csr",
      common_name: null, egs_serial: null, invoice_types: a.invoiceTypes ?? "1100", location: null, industry: null, vat_number: null, csr_pem: null,
      compliance_request_id: null, compliance_cert_pem: null, certificate_pem: null, cert_serial: null, cert_issuer: null, cert_not_after: null,
      chain_hash: null, clearance_off_until: null, checks: [], last_error: null, last_ok_at: null, expiry_alerted: null, created_by: null, created_at: now, updated_at: now,
    };
    this.units.set(unit.id, unit);
    this.secrets.set(unit.id, {});
    return unit;
  }

  addInvoice(id: string = randomUUID()): MemoryInvoice {
    const inv = { id, einvoice_status: null, einvoice_document_id: null, einvoice_seq: null };
    this.invoices.set(id, inv);
    return inv;
  }

  async getUnit(unitId: string) {
    const u = this.units.get(unitId);
    return u ? { ...u } : null;
  }

  async getSecrets(unitId: string) {
    return { ...(this.secrets.get(unitId) ?? {}) };
  }

  async updateUnit(unitId: string, patch: UnitPatch, secrets?: UnitSecrets) {
    const u = this.units.get(unitId);
    if (!u) throw new Error("unit not found");
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    this.units.set(unitId, { ...u, ...clean, updated_at: new Date().toISOString() });
    if (secrets) this.secrets.set(unitId, { ...(this.secrets.get(unitId) ?? {}), ...Object.fromEntries(Object.entries(secrets).filter(([, v]) => v !== undefined)) });
  }

  async readHead(unit: UnitRow) {
    return { lastSeq: this.counters.get(unit.seller_key) ?? 0, chainHash: this.units.get(unit.id)?.chain_hash ?? null };
  }

  async append(unit: UnitRow, invoiceId: string, expectedLastSeq: number, doc: NewDocument) {
    const inv = this.invoices.get(invoiceId) ?? this.addInvoice(invoiceId);
    const current = inv.einvoice_document_id ? this.documents.get(inv.einvoice_document_id) : null;
    if (current && current.status !== "rejected") return { id: current.id, icv: current.icv, existing: true };
    const u = this.units.get(unit.id)!;
    const last = this.counters.get(u.seller_key) ?? 0;
    const icv = last + 1;
    if (last !== expectedLastSeq || doc.icv !== icv || doc.pih !== (u.chain_hash ?? FIRST_PREVIOUS_HASH)) throw new ChainConflict("chain head moved");
    const now = new Date().toISOString();
    const row: DocumentRow = {
      id: randomUUID(), tenant_id: this.tenantId, invoice_id: invoiceId, unit_id: u.id, environment: u.environment, doc_type: doc.doc_type, flow: doc.flow,
      uuid: doc.uuid, icv, pih: doc.pih, invoice_hash: doc.invoice_hash, xml_signed: doc.xml_signed, xml_cleared: null, qr: doc.qr, snapshot: doc.snapshot,
      status: "prepared", http_status: null, zatca_status: null, warnings: [], errors: [], attempts: 0, next_attempt_at: now, claimed_at: null,
      deadline_at: doc.deadline_at, deadline_alerted: false, submitted_at: null, accepted_at: null, superseded_by: null, created_at: now, updated_at: now,
    };
    this.counters.set(u.seller_key, icv);
    this.documents.set(row.id, row);
    if (current) this.documents.set(current.id, { ...current, superseded_by: row.id });
    this.units.set(u.id, { ...u, chain_hash: doc.invoice_hash });
    this.invoices.set(invoiceId, { ...inv, einvoice_status: "prepared", einvoice_document_id: row.id, einvoice_seq: icv });
    return { id: row.id, icv, existing: false };
  }

  async getDocument(documentId: string) {
    const d = this.documents.get(documentId);
    return d ? { ...d } : null;
  }

  async claim(documentId: string, staleBefore: Date) {
    const d = this.documents.get(documentId);
    if (!d) return false;
    const stale = d.status === "submitted" && (!d.claimed_at || new Date(d.claimed_at) < staleBefore);
    if (d.status !== "prepared" && d.status !== "failed" && !stale) return false;
    this.documents.set(documentId, { ...d, status: "submitted", claimed_at: new Date().toISOString() });
    return true;
  }

  async setStatus(documentId: string, status: DocumentStatus, fields: StatusFields) {
    const d = this.documents.get(documentId);
    if (!d) throw new Error("document not found");
    // As einvoice_set_status: a null keeps the stored value, except next_attempt_at, which a null clears.
    const clean = Object.fromEntries(Object.entries(fields).filter(([k, v]) => v !== undefined && (v !== null || k === "next_attempt_at")));
    this.documents.set(documentId, { ...d, ...clean, status, claimed_at: null, updated_at: new Date().toISOString() });
    const inv = this.invoices.get(d.invoice_id);
    if (inv && inv.einvoice_document_id === documentId) this.invoices.set(inv.id, { ...inv, einvoice_status: status });
  }

  async log(entry: CallLog) {
    this.logs.push(entry);
  }
}
