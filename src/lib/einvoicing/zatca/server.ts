import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logChange } from "@/lib/changeLog";
import type { EinvoiceEvaluation } from "../evaluate";
import type { EinvoiceInvoiceInput, EinvoiceLineInput, ReadinessArea, ReadinessIssue } from "../rules";
import { pathOf } from "../validate";
import { appendWithRetry, ChainBusy, prepareDocument } from "./chain";
import { plainReasons } from "./messages";
import { submitDocument, type SubmitResult } from "./submit";
import { SupabaseZatcaStore, UNITS, UNIT_PUBLIC_COLUMNS } from "./supabaseStore";
import { ZatcaPending, type DocumentRow, type UnitRow } from "./types";
import { BUILDER_VERSION, ZatcaBuildError, type ZatcaSnapshot } from "./xml";

// Where an invoice meets ZATCA (design 10.1): find the seller's connected unit, build and sign the document into the
// chain, submit it, and say whether the send may go on. Every query is scoped with .eq("tenant_id", tenantId) on the
// service-role client; tenantId is the one the route got from requireTenantUser().

export const INLINE_TIMEOUT_MS = { clearance: 20_000, reporting: 5_000 } as const;

export type SellerZatca = { pending: boolean; submits: boolean; unit: UnitRow | null };

/** The workspace's connected units: "submits" once any seller has finished onboarding and is not disconnected. */
export async function loadCurrentUnits(admin: SupabaseClient, tenantId: string): Promise<{ pending: boolean; units: UnitRow[] }> {
  const { data, error } = await admin.from(UNITS).select(UNIT_PUBLIC_COLUMNS).eq("tenant_id", tenantId).eq("is_current", true);
  if (error) return { pending: true, units: [] };
  return { pending: false, units: (data ?? []) as unknown as UnitRow[] };
}

export async function zatcaForSeller(admin: SupabaseClient, tenantId: string, sellerKey: string): Promise<SellerZatca> {
  const { pending, units } = await loadCurrentUnits(admin, tenantId);
  const connected = units.filter((u) => u.step === "done" && u.status !== "disconnected");
  return { pending, submits: connected.length > 0, unit: connected.find((u) => u.seller_key === sellerKey) ?? null };
}

/** The readiness option for validate.ts: null when the workspace does not submit to ZATCA. */
export const readinessOption = (z: SellerZatca) => (z.submits ? { unitConnected: !!z.unit } : null);

type Loaded = {
  invoice: EinvoiceInvoiceInput & { id?: string; ref?: string; entity_id?: string | null; einvoice_document_id?: string | null };
  lines: (EinvoiceLineInput & { vat_exemption_code?: string | null })[];
};

export function snapshotBase(loaded: Loaded, ev: Pick<EinvoiceEvaluation, "docType" | "seller" | "buyer">, a: { uuid: string; issuedAt: string; originalRef: string | null }): Omit<ZatcaSnapshot, "icv" | "previousHash"> {
  const inv = loaded.invoice;
  const path = pathOf(ev.docType, ev.buyer);
  const buyerNamed = !!(ev.buyer.name || ev.buyer.name_ar);
  return {
    builderVersion: BUILDER_VERSION,
    ref: inv.ref ?? "",
    uuid: a.uuid,
    issuedAt: a.issuedAt,
    docType: ev.docType,
    path,
    supplyDate: inv.supply_date ?? null,
    originalRef: a.originalRef,
    reason: inv.credit_reason ?? null,
    seller: ev.seller,
    buyer: path === "standard" || buyerNamed ? ev.buyer : null,
    discount: { discount_type: inv.discount_type ?? null, discount_pct: inv.discount_pct ?? null, discount_fixed: inv.discount_fixed ?? null },
    lines: loaded.lines.map((l) => ({
      description: l.description, uom: l.uom ?? null, qty: Number(l.qty), rate: Number(l.rate), amount: Number(l.amount),
      vat_category: l.vat_category ?? null, vat_rate: l.vat_rate == null ? null : Number(l.vat_rate),
      vat_exemption_reason: l.vat_exemption_reason ?? null, vat_exemption_code: l.vat_exemption_code ?? null,
    })),
  };
}

const AREA: Record<string, ReadinessArea> = { seller: "seller", buyer: "buyer", invoice: "invoice", lines: "lines", zatca: "invoice" };

/** ZATCA's reasons in the readiness-issue shape the invoice screen already lists. */
export function reasonsAsIssues(r: Pick<SubmitResult, "errors">): ReadinessIssue[] {
  return plainReasons(r.errors).map((p, i) => ({ field: `zatca.${p.code ?? i}`, area: AREA[p.area] ?? "invoice", message: p.text }));
}

export type ZatcaGate =
  | { block: false; status: string | null }
  | { block: true; status: number; body: { error: string; issues?: ReadinessIssue[]; zatca?: string } };

type Actor = { id?: string | null; email?: string | null } | null | undefined;

async function logZatca(tenantId: string, invoiceId: string, ref: string | null, field: string, to: string, actor: Actor) {
  await logChange(null as unknown as SupabaseClient, {
    tenantId, objectType: "invoices", objectId: invoiceId, objectLabel: ref, action: "update",
    actorId: actor?.id ?? null, actorEmail: actor?.email ?? null, changes: [{ field, from: null, to }],
    via: actor ? null : "ZATCA job",
  });
}

export function statusWords(r: SubmitResult): string {
  if (r.status === "cleared" || r.status === "reported") return `${r.status === "cleared" ? "Cleared" : "Reported"}${r.warnings.length ? " with warnings" : ""}`;
  if (r.status === "rejected") return `Rejected: ${r.errors.map((e) => e.code ?? e.message).join(", ")}`.slice(0, 300);
  if (r.status === "failed") return "Failed (stopped retrying)";
  return "Waiting for ZATCA";
}

/**
 * Sends one invoice to ZATCA inside "Send". A standard document must be cleared before the buyer gets it, so anything
 * but cleared (or reported after a 303) blocks the send; a simplified one is valid when issued, so the send always goes
 * on and the job reports it if this try does not.
 */
export async function sendInvoiceToZatca(admin: SupabaseClient, tenantId: string, invoiceId: string, a: {
  unit: UnitRow; loaded: Loaded; ev: Pick<EinvoiceEvaluation, "docType" | "seller" | "buyer">; issuedAt: string; actor?: Actor;
}): Promise<ZatcaGate> {
  const ref = a.loaded.invoice.ref ?? null;
  const store = new SupabaseZatcaStore(admin, tenantId, { refLabels: new Map([[invoiceId, ref ?? ""]]) });
  try {
    const current: DocumentRow | null = a.loaded.invoice.einvoice_document_id ? await store.getDocument(a.loaded.invoice.einvoice_document_id) : null;
    if (current && (current.status === "cleared" || current.status === "reported")) return { block: false, status: current.status };

    let documentId: string;
    let flow: "clearance" | "reporting";
    if (current && current.status !== "rejected") {
      documentId = current.id;
      flow = current.flow;
    } else {
      let originalRef: string | null = null;
      if (a.loaded.invoice.original_invoice_id) {
        const { data } = await admin.from("invoices").select("ref").eq("id", a.loaded.invoice.original_invoice_id).eq("tenant_id", tenantId).maybeSingle();
        originalRef = (data as { ref?: string } | null)?.ref ?? null;
      }
      // A corrected invoice is a new document with a new UUID (design 6); the first document keeps the invoice's UUID.
      const uuid = current ? randomUUID() : a.loaded.invoice.einvoice_uuid ?? randomUUID();
      const base = snapshotBase(a.loaded, a.ev, { uuid, issuedAt: a.issuedAt, originalRef });
      const secrets = await store.getSecrets(a.unit.id);
      const appended = await appendWithRetry(store, a.unit, invoiceId, (head) => prepareDocument(base, a.unit, secrets, head, new Date()));
      documentId = appended.id;
      flow = base.path === "standard" ? "clearance" : "reporting";
      if (!appended.existing) await logZatca(tenantId, invoiceId, ref, "ZATCA", `Prepared, counter ${appended.icv}${current ? " (corrected document)" : ""}`, a.actor);
    }

    const result = await submitDocument(store, documentId, { timeoutMs: INLINE_TIMEOUT_MS[flow] });
    if (result.status !== "busy" && result.status !== "skipped") await logZatca(tenantId, invoiceId, ref, "ZATCA", statusWords(result), a.actor);
    if (flow === "reporting") return { block: false, status: result.status };
    if (result.status === "cleared" || result.status === "reported") return { block: false, status: result.status };
    if (result.status === "rejected") {
      return { block: true, status: 422, body: { error: "ZATCA rejected this invoice. Fix the reasons below and send it again.", issues: reasonsAsIssues(result), zatca: "rejected" } };
    }
    return { block: true, status: 503, body: { error: result.message && result.status === "skipped" ? result.message : "ZATCA did not answer. Try again in a minute; the invoice is kept ready.", zatca: result.status } };
  } catch (e) {
    if (e instanceof ZatcaBuildError) return { block: true, status: 422, body: { error: e.message } };
    if (e instanceof ChainBusy) return { block: true, status: 503, body: { error: e.message } };
    if (e instanceof ZatcaPending) return { block: false, status: null };
    console.error("[zatca] send failed", (e as Error).message);
    return { block: true, status: 500, body: { error: "Could not send the invoice to ZATCA. Try again." } };
  }
}

/** ZATCA's cleared XML of an invoice, as an email attachment; null for anything not cleared (or while 0295 is pending). */
export async function clearedXmlAttachment(admin: SupabaseClient, tenantId: string, invoiceId: string): Promise<{ filename: string; content: Buffer } | null> {
  const { data: inv, error } = await admin.from("invoices").select("ref, einvoice_document_id, einvoice_status").eq("id", invoiceId).eq("tenant_id", tenantId).maybeSingle();
  const row = inv as { ref?: string; einvoice_document_id?: string | null; einvoice_status?: string | null } | null;
  if (error || !row?.einvoice_document_id || row.einvoice_status !== "cleared") return null;
  const { data: doc } = await admin.from("einvoice_documents").select("xml_cleared").eq("id", row.einvoice_document_id).eq("tenant_id", tenantId).maybeSingle();
  const xml = (doc as { xml_cleared?: string | null } | null)?.xml_cleared;
  return xml ? { filename: `${row.ref ?? "invoice"}.xml`, content: Buffer.from(xml, "utf8") } : null;
}

export type InvoiceZatcaStatus = {
  submits: boolean;
  status: string | null;
  environment: string | null;
  flow: "clearance" | "reporting" | null;
  icv: number | null;
  acceptedAt: string | null;
  submittedAt: string | null;
  attempts: number;
  reasons: { text: string; area: string; original: string }[];
  warnings: string[];
};

/** What the invoice's "Saudi e-invoice" panel shows about ZATCA (design 8.3). Null when the workspace does not submit. */
export async function zatcaStatusOf(admin: SupabaseClient, tenantId: string, invoiceId: string): Promise<InvoiceZatcaStatus | null> {
  const { pending, units } = await loadCurrentUnits(admin, tenantId);
  if (pending) return null;
  const submits = units.some((u) => u.step === "done" && u.status !== "disconnected");
  const { data: inv } = await admin.from("invoices").select("einvoice_document_id").eq("id", invoiceId).eq("tenant_id", tenantId).maybeSingle();
  const docId = (inv as { einvoice_document_id?: string | null } | null)?.einvoice_document_id ?? null;
  if (!docId) return submits ? { submits, status: null, environment: null, flow: null, icv: null, acceptedAt: null, submittedAt: null, attempts: 0, reasons: [], warnings: [] } : null;
  const { data: doc } = await admin.from("einvoice_documents")
    .select("status, environment, flow, icv, accepted_at, submitted_at, attempts, errors, warnings").eq("id", docId).eq("tenant_id", tenantId).maybeSingle();
  const d = doc as Pick<DocumentRow, "status" | "environment" | "flow" | "icv" | "accepted_at" | "submitted_at" | "attempts" | "errors" | "warnings"> | null;
  if (!d) return null;
  return {
    submits: true, status: d.status, environment: d.environment, flow: d.flow, icv: d.icv, acceptedAt: d.accepted_at, submittedAt: d.submitted_at,
    attempts: d.attempts, reasons: plainReasons(d.errors).map((r) => ({ text: r.text, area: r.area, original: r.original })),
    warnings: plainReasons(d.warnings).map((w) => w.text),
  };
}
