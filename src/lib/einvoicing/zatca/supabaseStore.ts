import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sealSecret, unsealSecret } from "@/lib/encryption";
import { isSchemaPending } from "@/lib/marketing/pending";
import { recordMessage } from "@/lib/middleware/messages";
import { ChainConflict, ZatcaPending, type CallLog, type DocumentRow, type DocumentStatus, type NewDocument, type StatusFields, type UnitPatch, type UnitRow, type UnitSecrets, type ZatcaStore } from "./types";

// The database ZatcaStore. `admin` is the service-role client, so every query below carries .eq("tenant_id", tenantId)
// itself (einvoice_units has no policy at all; RLS would not help a service-role read anyway). tenantId is always the one
// the route got from requireTenantUser(), or the cron's own row. Secrets are sealed here on the way in and unsealed on the
// way out; nothing else in the ZATCA code sees a sealed value, and no route ever returns one.

export const UNITS = "einvoice_units";
export const DOCUMENTS = "einvoice_documents";
export const CONNECTOR_ID = "zatca";

/** Every unit column except the secrets. */
export const UNIT_PUBLIC_COLUMNS = [
  "id", "tenant_id", "seller_key", "environment", "is_current", "status", "step", "common_name", "egs_serial", "invoice_types", "location", "industry",
  "vat_number", "csr_pem", "compliance_request_id", "compliance_cert_pem", "certificate_pem", "cert_serial", "cert_issuer", "cert_not_after", "chain_hash",
  "clearance_off_until", "checks", "last_error", "last_ok_at", "expiry_alerted", "created_by", "created_at", "updated_at",
].join(", ");

const SECRET_COLUMNS: Record<keyof UnitSecrets, string> = {
  privateKeyPem: "private_key",
  complianceToken: "compliance_token",
  complianceSecret: "compliance_secret",
  productionToken: "production_token",
  productionSecret: "production_secret",
};

const pendingOr = (error: { code?: string; message?: string } | null, what: string): never => {
  if (isSchemaPending(error) || error?.code === "42883" || error?.code === "PGRST202") throw new ZatcaPending("Needs a database update (0295_zatca_direct.sql).");
  throw new Error(`${what}: ${error?.message ?? "failed"}`);
};

export class SupabaseZatcaStore implements ZatcaStore {
  constructor(private readonly admin: SupabaseClient, readonly tenantId: string, private readonly ctx: { refLabels?: Map<string, string> } = {}) {}

  async getUnit(unitId: string): Promise<UnitRow | null> {
    const { data, error } = await this.admin.from(UNITS).select(UNIT_PUBLIC_COLUMNS).eq("id", unitId).eq("tenant_id", this.tenantId).maybeSingle();
    if (error) pendingOr(error, "read unit");
    return (data as unknown as UnitRow | null) ?? null;
  }

  async getSecrets(unitId: string): Promise<UnitSecrets> {
    const { data, error } = await this.admin.from(UNITS).select(Object.values(SECRET_COLUMNS).join(", ")).eq("id", unitId).eq("tenant_id", this.tenantId).maybeSingle();
    if (error) pendingOr(error, "read unit");
    const row = (data ?? {}) as Record<string, string | null>;
    const out: UnitSecrets = {};
    for (const [k, col] of Object.entries(SECRET_COLUMNS) as [keyof UnitSecrets, string][]) out[k] = unsealSecret(row[col]);
    return out;
  }

  async updateUnit(unitId: string, patch: UnitPatch, secrets?: UnitSecrets): Promise<void> {
    const row: Record<string, unknown> = { ...patch, updated_at: new Date().toISOString() };
    delete row.tenant_id;
    if (secrets) for (const [k, col] of Object.entries(SECRET_COLUMNS) as [keyof UnitSecrets, string][]) if (secrets[k] !== undefined) row[col] = sealSecret(secrets[k]) ?? null;
    const { error } = await this.admin.from(UNITS).update(row).eq("id", unitId).eq("tenant_id", this.tenantId);
    if (error) pendingOr(error, "update unit");
  }

  async readHead(unit: UnitRow) {
    const [{ data: c, error: ce }, { data: u, error: ue }] = await Promise.all([
      this.admin.from("einvoice_counters").select("last_seq").eq("tenant_id", this.tenantId).eq("seller_key", unit.seller_key).maybeSingle(),
      this.admin.from(UNITS).select("chain_hash").eq("id", unit.id).eq("tenant_id", this.tenantId).maybeSingle(),
    ]);
    if (ce) pendingOr(ce, "read counter");
    if (ue) pendingOr(ue, "read unit");
    return { lastSeq: Number((c as { last_seq?: number } | null)?.last_seq ?? 0), chainHash: (u as { chain_hash?: string | null } | null)?.chain_hash ?? null };
  }

  async append(unit: UnitRow, invoiceId: string, expectedLastSeq: number, doc: NewDocument) {
    const { data, error } = await this.admin.rpc("einvoice_append_document", {
      p_tenant: this.tenantId, p_unit: unit.id, p_invoice: invoiceId, p_expected_last_seq: expectedLastSeq, p_doc: doc,
    });
    if (error) {
      if (error.code === "40001") throw new ChainConflict(error.message);
      if (error.code === "P0002") throw new Error("Invoice or unit not found.");
      pendingOr(error, "append document");
    }
    const r = (data ?? {}) as { id: string; icv: number; existing: boolean };
    return { id: r.id, icv: Number(r.icv), existing: r.existing === true };
  }

  async getDocument(documentId: string): Promise<DocumentRow | null> {
    const { data, error } = await this.admin.from(DOCUMENTS).select("*").eq("id", documentId).eq("tenant_id", this.tenantId).maybeSingle();
    if (error) pendingOr(error, "read document");
    return (data as DocumentRow | null) ?? null;
  }

  async claim(documentId: string, staleBefore: Date): Promise<boolean> {
    const { data, error } = await this.admin.from(DOCUMENTS)
      .update({ status: "submitted", claimed_at: new Date().toISOString() })
      .eq("id", documentId).eq("tenant_id", this.tenantId)
      .or(`status.eq.prepared,status.eq.failed,and(status.eq.submitted,claimed_at.lt.${staleBefore.toISOString()})`)
      .select("id");
    if (error) pendingOr(error, "claim document");
    return (data ?? []).length > 0;
  }

  async setStatus(documentId: string, status: DocumentStatus, fields: StatusFields): Promise<void> {
    const { error } = await this.admin.rpc("einvoice_set_status", { p_tenant: this.tenantId, p_document: documentId, p_status: status, p_fields: fields });
    if (error) pendingOr(error, "set status");
  }

  async log(entry: CallLog): Promise<void> {
    await recordMessage(this.admin, {
      tenantId: this.tenantId,
      direction: "out",
      channel: "connector",
      connectorId: CONNECTOR_ID,
      entity: entry.op,
      objectType: entry.invoiceId ? "invoices" : "einvoice_unit",
      objectId: entry.invoiceId ?? null,
      refLabel: entry.refLabel ?? (entry.invoiceId ? this.ctx.refLabels?.get(entry.invoiceId) ?? null : null),
      status: entry.status,
      httpStatus: entry.httpStatus,
      durationMs: entry.durationMs,
      error: entry.error ?? null,
      summary: entry.summary ?? {},
    });
  }
}
