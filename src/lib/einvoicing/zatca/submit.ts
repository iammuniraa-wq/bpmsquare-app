import { findFirst, parseXml, textOf, type XElement } from "./c14n";
import { NS } from "./hash";
import { documentBody, readValidation, zatcaCall, type ApiAnswer, type ApiOptions, type Credentials } from "./api";
import type { DocumentRow, DocumentStatus, UnitRow, ZatcaMessage, ZatcaStore } from "./types";

// Clearance and reporting of one stored document, and what each ZATCA answer means (design 3.4). A retry sends the stored
// bytes again -- nothing is rebuilt, so the hash and the chain never change.

export const BACKOFF_MINUTES = [1, 5, 15, 60];
export const LATER_BACKOFF_MINUTES = 180;
export const MAX_CLEARANCE_ATTEMPTS = 10;
export const CLAIM_STALE_MS = 2 * 60_000;
export const CLEARANCE_OFF_MS = 3600_000;

export function backoffMs(attempts: number): number {
  return (BACKOFF_MINUTES[attempts - 1] ?? LATER_BACKOFF_MINUTES) * 60_000;
}

export type Outcome =
  | { kind: "accepted"; status: "cleared" | "reported"; warnings: ZatcaMessage[]; clearedXml: string | null; zatcaStatus: string | null }
  | { kind: "rejected"; warnings: ZatcaMessage[]; errors: ZatcaMessage[]; zatcaStatus: string | null }
  | { kind: "clearance_off" }
  | { kind: "auth"; message: string }
  | { kind: "retry"; message: string };

/** One ZATCA answer to a clearance or reporting call, read into what we do next. Pure. */
export function readOutcome(a: ApiAnswer, flow: "clearance" | "reporting"): Outcome {
  const v = readValidation(a.body);
  const zatcaStatus = (typeof a.body?.clearanceStatus === "string" ? a.body.clearanceStatus : typeof a.body?.reportingStatus === "string" ? a.body.reportingStatus : null) as string | null;
  const clearedB64 = typeof a.body?.clearedInvoice === "string" ? a.body.clearedInvoice : null;
  const clearedXml = clearedB64 ? Buffer.from(clearedB64, "base64").toString("utf8") : null;
  const accepted = (status: "cleared" | "reported"): Outcome => ({ kind: "accepted", status, warnings: v.warnings, clearedXml, zatcaStatus });
  if (a.status === 0) return { kind: "retry", message: a.networkError ?? "ZATCA did not answer." };
  if (a.status === 200 || a.status === 202) {
    if (zatcaStatus === "NOT_CLEARED" || zatcaStatus === "NOT_REPORTED") return { kind: "rejected", warnings: v.warnings, errors: v.errors, zatcaStatus };
    return accepted(flow === "clearance" ? "cleared" : "reported");
  }
  // 208 (clearance) = this hash was submitted before; the body carries the earlier result.
  if (a.status === 208) return zatcaStatus === "CLEARED" ? accepted("cleared") : { kind: "retry", message: "ZATCA says this document was sent before." };
  if (a.status === 303) return { kind: "clearance_off" };
  // 409 (reporting) = already reported successfully earlier.
  if (a.status === 409) return accepted("reported");
  if (a.status === 400) return { kind: "rejected", warnings: v.warnings, errors: v.errors.length ? v.errors : [{ code: null, message: "ZATCA refused the document." }], zatcaStatus };
  if (a.status === 401 || a.status === 403) return { kind: "auth", message: "ZATCA did not accept the unit's certificate. Renew or reconnect the unit." };
  return { kind: "retry", message: `ZATCA answered ${a.status}. It will be tried again.` };
}

const isEl = (el: XElement, ns: string, local: string) => el.ns === ns && el.local === local;

/** The QR text inside an XML (ZATCA's stamped one for a cleared document). */
export function qrFromXml(xml: string): string | null {
  try {
    const root = parseXml(xml);
    const ref = findFirst(root, (e) => isEl(e, NS.cac, "AdditionalDocumentReference")
      && e.children.some((c) => c.kind === "element" && isEl(c, NS.cbc, "ID") && textOf(c) === "QR"));
    const bin = ref ? findFirst(ref, (e) => isEl(e, NS.cbc, "EmbeddedDocumentBinaryObject")) : null;
    const text = bin ? textOf(bin).trim() : "";
    return text || null;
  } catch {
    return null;
  }
}

export type SubmitResult = {
  status: DocumentStatus | "busy" | "skipped";
  httpStatus: number | null;
  warnings: ZatcaMessage[];
  errors: ZatcaMessage[];
  message?: string;
};

export type SubmitOptions = {
  now?: Date;
  timeoutMs?: number;
  api?: ApiOptions;
  /** "Retry now" on a failed document, or on a unit in error after it was renewed. */
  force?: boolean;
};

const FINAL: DocumentStatus[] = ["cleared", "reported", "rejected"];

export async function submitDocument(store: ZatcaStore, documentId: string, opts: SubmitOptions = {}): Promise<SubmitResult> {
  const now = opts.now ?? new Date();
  const doc = await store.getDocument(documentId);
  if (!doc) return { status: "skipped", httpStatus: null, warnings: [], errors: [], message: "Document not found." };
  if (FINAL.includes(doc.status)) return { status: doc.status, httpStatus: doc.http_status, warnings: doc.warnings, errors: doc.errors };
  if (doc.status === "failed" && !opts.force) return { status: "failed", httpStatus: doc.http_status, warnings: doc.warnings, errors: doc.errors };
  const unit = await store.getUnit(doc.unit_id);
  if (!unit) return { status: "skipped", httpStatus: null, warnings: [], errors: [], message: "The unit is gone." };
  if (!opts.force && (unit.status === "error" || unit.status === "disconnected" || unit.status === "expired")) {
    return { status: "skipped", httpStatus: null, warnings: [], errors: [], message: "The unit needs attention before anything more is sent." };
  }
  if (!(await store.claim(documentId, new Date(now.getTime() - CLAIM_STALE_MS)))) {
    return { status: "busy", httpStatus: null, warnings: [], errors: [], message: "This document is being sent right now." };
  }
  const secrets = await store.getSecrets(unit.id);
  if (!secrets.productionToken || !secrets.productionSecret) {
    await store.setStatus(documentId, "prepared", {});
    return { status: "skipped", httpStatus: null, warnings: [], errors: [], message: "The unit is not connected yet." };
  }
  const auth: Credentials = { token: secrets.productionToken, secret: secrets.productionSecret };
  const attempts = doc.attempts + 1;
  const clearanceOff = !!unit.clearance_off_until && new Date(unit.clearance_off_until).getTime() > now.getTime();
  let flow: "clearance" | "reporting" = doc.flow === "clearance" && !clearanceOff ? "clearance" : "reporting";
  let answer = await send(store, doc, unit, flow, auth, opts);
  let outcome = readOutcome(answer, flow);
  if (outcome.kind === "clearance_off") {
    await store.updateUnit(unit.id, { clearance_off_until: new Date(now.getTime() + CLEARANCE_OFF_MS).toISOString() });
    flow = "reporting";
    answer = await send(store, doc, unit, flow, auth, opts);
    outcome = readOutcome(answer, flow);
    if (outcome.kind === "clearance_off") outcome = { kind: "retry", message: "ZATCA sent the document back and forth. It will be tried again." };
  }
  const base = { attempts, http_status: answer.status || null, submitted_at: now.toISOString() };

  switch (outcome.kind) {
    case "accepted": {
      const stampedQr = outcome.clearedXml ? qrFromXml(outcome.clearedXml) : null;
      await store.setStatus(documentId, outcome.status, {
        ...base, zatca_status: outcome.zatcaStatus, warnings: outcome.warnings, errors: [], xml_cleared: outcome.clearedXml,
        qr: stampedQr ?? undefined, accepted_at: now.toISOString(), next_attempt_at: null,
      });
      await store.updateUnit(unit.id, { last_ok_at: now.toISOString(), last_error: null });
      return { status: outcome.status, httpStatus: answer.status, warnings: outcome.warnings, errors: [] };
    }
    case "rejected":
      await store.setStatus(documentId, "rejected", { ...base, zatca_status: outcome.zatcaStatus, warnings: outcome.warnings, errors: outcome.errors, next_attempt_at: null });
      return { status: "rejected", httpStatus: answer.status, warnings: outcome.warnings, errors: outcome.errors };
    case "auth":
      await store.setStatus(documentId, "prepared", { ...base, errors: [{ code: null, message: outcome.message }], next_attempt_at: new Date(now.getTime() + backoffMs(attempts)).toISOString() });
      await store.updateUnit(unit.id, { status: "error", last_error: outcome.message });
      return { status: "prepared", httpStatus: answer.status, warnings: [], errors: [], message: outcome.message };
    default: {
      const message = outcome.kind === "retry" ? outcome.message : "ZATCA did not answer.";
      const pastDeadline = doc.deadline_at ? now.getTime() > new Date(doc.deadline_at).getTime() : false;
      const giveUp = doc.flow === "reporting" ? pastDeadline : attempts >= MAX_CLEARANCE_ATTEMPTS;
      await store.setStatus(documentId, giveUp ? "failed" : "prepared", {
        ...base, errors: [{ code: null, message }], next_attempt_at: giveUp ? null : new Date(now.getTime() + backoffMs(attempts)).toISOString(),
      });
      return { status: giveUp ? "failed" : "prepared", httpStatus: answer.status || null, warnings: [], errors: [], message };
    }
  }
}

async function send(store: ZatcaStore, doc: DocumentRow, unit: UnitRow, flow: "clearance" | "reporting", auth: Credentials, opts: SubmitOptions): Promise<ApiAnswer> {
  const answer = await zatcaCall(unit.environment, flow, {
    body: documentBody({ invoiceHash: doc.invoice_hash, uuid: doc.uuid, xml: doc.xml_signed }),
    auth,
    clearanceStatus: flow === "clearance" ? "1" : "0",
  }, { ...opts.api, timeoutMs: opts.timeoutMs ?? opts.api?.timeoutMs });
  const v = readValidation(answer.body);
  await store.log({
    op: flow,
    status: answer.status >= 200 && answer.status < 300 || answer.status === 409 ? "ok" : answer.status === 0 || answer.status >= 500 ? "pending" : "failed",
    httpStatus: answer.status || null,
    durationMs: answer.ms,
    error: answer.networkError ?? (v.errors[0] ? `${v.errors[0].code ?? ""} ${v.errors[0].message}`.trim() : null),
    invoiceId: doc.invoice_id,
    summary: { flow, icv: doc.icv, environment: unit.environment, warnings: v.warnings.length, errors: v.errors.length },
  });
  return answer;
}
