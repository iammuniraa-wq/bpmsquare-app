import type { EinvoiceSeller } from "../rules";
import { documentBody, readCsid, readValidation, zatcaCall, type ApiOptions, type Credentials } from "./api";
import { certificateFromBinarySecurityToken } from "./cert";
import { buildCsr, csrForApi, egsSerialNumber, generateUnitKeyPair, unitCommonName, type UnitInvoiceTypes } from "./csr";
import { SAMPLE_KINDS, sampleSnapshot, signChain, type SampleKind } from "./samples";
import type { ComplianceCheck, UnitPatch, UnitRow, ZatcaMessage, ZatcaStore } from "./types";

// Onboarding of one unit (design 3.3), resumable by `step`: key + CSR and the compliance CSID (needs the one-time code),
// the compliance checks, then the production CSID. A failed check restarts with a new code and a new CSR, as ZATCA
// requires. The one-time code is used for one call and never stored or logged. Renewal (PATCH /production/csids) keeps
// the old key and certificate until the new ones are in hand, so a failed renewal leaves the unit working.

export const APP_VERSION = "1.0";

export type OnboardInput = {
  otp?: string | null;
  seller: EinvoiceSeller;
  /** Subject OU; defaults to the seller's city. */
  organizationUnit?: string | null;
  now?: Date;
  api?: ApiOptions;
};

export type StepLine = { step: "csr" | "ccsid" | "checks" | "pcsid" | "done"; ok: boolean; text: string };

export type OnboardResult = {
  ok: boolean;
  unit: UnitRow | null;
  /** The last step reached, for the progress list. */
  lines: StepLine[];
  needsOtp: boolean;
  error?: string;
  errors?: ZatcaMessage[];
};

export const OTP_RE = /^\d{6}$/;

export function sampleKindsFor(types: UnitInvoiceTypes | null): SampleKind[] {
  if (types === "1000") return SAMPLE_KINDS.filter((k) => k.startsWith("standard"));
  if (types === "0100") return SAMPLE_KINDS.filter((k) => k.startsWith("simplified"));
  return SAMPLE_KINDS;
}

type Material = { privateKeyPem: string; publicKeyDer: Buffer; csrPem: string; patch: UnitPatch };

function newMaterial(unit: UnitRow, input: OnboardInput): Material {
  const kp = generateUnitKeyPair();
  const commonName = unit.common_name ?? unitCommonName(input.seller.name ?? "Unit");
  const egsSerial = unit.egs_serial ?? egsSerialNumber(APP_VERSION);
  const vat = input.seller.vat_number ?? "";
  const csr = buildCsr({
    environment: unit.environment,
    commonName,
    organizationName: (input.seller.name ?? input.seller.name_ar ?? "").slice(0, 64),
    organizationUnit: (input.organizationUnit || input.seller.address.city || "Head office").slice(0, 64),
    egsSerial,
    vatNumber: vat,
    invoiceTypes: unit.invoice_types ?? "1100",
    location: unit.location || input.seller.address.city || "Riyadh",
    industry: unit.industry || "Trading",
  }, kp.privateKeyPem);
  return { privateKeyPem: kp.privateKeyPem, publicKeyDer: kp.publicKeyDer, csrPem: csr.pem, patch: { csr_pem: csr.pem, common_name: commonName, egs_serial: egsSerial, vat_number: vat } };
}

const firstError = (errors: ZatcaMessage[], fallback: string) => (errors[0] ? `${errors[0].code ? `${errors[0].code}: ` : ""}${errors[0].message}` : fallback);

async function complianceCsid(store: ZatcaStore, unit: UnitRow, csrPem: string, otp: string, api?: ApiOptions) {
  const a = await zatcaCall(unit.environment, "compliance_csid", { body: { csr: csrForApi({ pem: csrPem, der: Buffer.alloc(0) }) }, otp }, api);
  const csid = readCsid(a.body);
  const v = readValidation(a.body);
  await store.log({ op: "compliance_csid", status: csid ? "ok" : "failed", httpStatus: a.status || null, durationMs: a.ms, error: csid ? null : a.networkError ?? firstError(v.errors, `HTTP ${a.status}`), summary: { environment: unit.environment } });
  return { csid, errors: v.errors, networkError: a.networkError, status: a.status };
}

/** The compliance checks with throw-away sample documents signed by the compliance certificate. */
export async function runComplianceChecks(store: ZatcaStore, unit: UnitRow, seller: EinvoiceSeller, keyPem: string, complianceCertPem: string, auth: Credentials, now: Date, api?: ApiOptions): Promise<ComplianceCheck[]> {
  const kinds = sampleKindsFor(unit.invoice_types);
  const snaps = kinds.map((k, i) => sampleSnapshot(k, seller, now, i + 1));
  const chain = signChain(snaps, { privateKeyPem: keyPem, certificate: complianceCertPem }, { lastIcv: 0, lastHash: null }, now);
  const checks: ComplianceCheck[] = [];
  for (const [i, d] of chain.documents.entries()) {
    const a = await zatcaCall(unit.environment, "compliance_check", { body: documentBody({ invoiceHash: d.invoiceHash, uuid: d.snapshot.uuid, xml: d.xml }), auth }, api);
    const v = readValidation(a.body);
    const status = (a.body?.clearanceStatus ?? a.body?.reportingStatus ?? null) as string | null;
    const passed = (a.status === 200 || a.status === 202) && v.errors.length === 0 && status !== "NOT_CLEARED" && status !== "NOT_REPORTED";
    checks.push({ kind: kinds[i], passed, status, warnings: v.warnings, errors: passed ? [] : (v.errors.length ? v.errors : [{ code: null, message: a.networkError ?? `HTTP ${a.status}` }]) });
    await store.log({ op: "compliance_check", status: passed ? "ok" : "failed", httpStatus: a.status || null, durationMs: a.ms, error: passed ? null : firstError(checks[i].errors, "Check failed"), summary: { kind: kinds[i], environment: unit.environment } });
  }
  return checks;
}

async function productionCsid(store: ZatcaStore, unit: UnitRow, requestId: string, auth: Credentials, api?: ApiOptions) {
  const a = await zatcaCall(unit.environment, "production_csid", { body: { compliance_request_id: requestId }, auth }, api);
  const csid = readCsid(a.body);
  const v = readValidation(a.body);
  await store.log({ op: "production_csid", status: csid ? "ok" : "failed", httpStatus: a.status || null, durationMs: a.ms, error: csid ? null : a.networkError ?? firstError(v.errors, `HTTP ${a.status}`), summary: { environment: unit.environment } });
  return { csid, errors: v.errors, networkError: a.networkError };
}

function certPatch(token: string): UnitPatch {
  const cert = certificateFromBinarySecurityToken(token);
  return { certificate_pem: cert.pem, cert_serial: cert.serialDecimal, cert_issuer: cert.issuerName, cert_not_after: cert.validTo.toISOString(), expiry_alerted: null };
}

export async function runOnboarding(store: ZatcaStore, unitId: string, input: OnboardInput): Promise<OnboardResult> {
  const now = input.now ?? new Date();
  let unit = await store.getUnit(unitId);
  if (!unit) return { ok: false, unit: null, lines: [], needsOtp: false, error: "Unit not found." };
  const lines: StepLine[] = [];
  const reload = async () => (unit = await store.getUnit(unitId));
  const fail = async (patch: UnitPatch, error: string, needsOtp: boolean, errors?: ZatcaMessage[]): Promise<OnboardResult> => {
    await store.updateUnit(unitId, { ...patch, last_error: error });
    return { ok: false, unit: await reload(), lines, needsOtp, error, errors };
  };
  if (unit.step === "done" && unit.status === "active") return { ok: true, unit, lines: [{ step: "done", ok: true, text: "Connected" }], needsOtp: false };

  if (unit.step === "csr" || unit.step === "ccsid") {
    const otp = (input.otp ?? "").trim();
    if (!OTP_RE.test(otp)) return { ok: false, unit, lines, needsOtp: true, error: "Type the six-digit one-time code from Fatoora." };
    let m: Material;
    try {
      m = newMaterial(unit, input);
    } catch (e) {
      return fail({}, (e as Error).message, false);
    }
    await store.updateUnit(unitId, { ...m.patch, step: "ccsid", status: "draft", checks: [], compliance_request_id: null, compliance_cert_pem: null }, { privateKeyPem: m.privateKeyPem });
    lines.push({ step: "csr", ok: true, text: "Key and request created" });
    const r = await complianceCsid(store, unit, m.csrPem, otp, input.api);
    if (!r.csid) {
      lines.push({ step: "ccsid", ok: false, text: "Test certificate refused" });
      return fail({}, r.networkError ?? firstError(r.errors, `ZATCA answered ${r.status}.`), true, r.errors);
    }
    const ccert = certificateFromBinarySecurityToken(r.csid.token);
    await store.updateUnit(unitId, { step: "checks", status: "compliance", compliance_request_id: r.csid.requestId, compliance_cert_pem: ccert.pem, last_error: null }, { complianceToken: r.csid.token, complianceSecret: r.csid.secret });
    lines.push({ step: "ccsid", ok: true, text: "Test certificate received" });
    await reload();
  }

  const secrets = await store.getSecrets(unitId);
  if (unit!.step === "checks") {
    if (!secrets.privateKeyPem || !secrets.complianceToken || !secrets.complianceSecret || !unit!.compliance_cert_pem) {
      return fail({ step: "csr" }, "The test certificate is missing. Connect again with a new code.", true);
    }
    const checks = await runComplianceChecks(store, unit!, input.seller, secrets.privateKeyPem, unit!.compliance_cert_pem, { token: secrets.complianceToken, secret: secrets.complianceSecret }, now, input.api);
    const passed = checks.every((c) => c.passed);
    lines.push({ step: "checks", ok: passed, text: `${checks.filter((c) => c.passed).length} of ${checks.length} sample documents passed` });
    if (!passed) {
      const bad = checks.find((c) => !c.passed)!;
      return fail({ checks, step: "csr", status: "draft" }, `Sample ${bad.kind.replace("_", " ")}: ${firstError(bad.errors, "refused")}`, true, bad.errors);
    }
    await store.updateUnit(unitId, { checks, step: "pcsid", last_error: null });
    await reload();
  }

  if (unit!.step === "pcsid") {
    if (!secrets.complianceToken || !secrets.complianceSecret || !unit!.compliance_request_id) return fail({ step: "csr" }, "The test certificate is missing. Connect again with a new code.", true);
    const r = await productionCsid(store, unit!, unit!.compliance_request_id, { token: secrets.complianceToken, secret: secrets.complianceSecret }, input.api);
    if (!r.csid) {
      lines.push({ step: "pcsid", ok: false, text: "Live certificate refused" });
      // Network trouble resumes from here with no new code; a refusal restarts.
      return fail(r.networkError ? {} : { step: "csr" }, r.networkError ?? firstError(r.errors, "ZATCA refused the live certificate."), !r.networkError, r.errors);
    }
    await store.updateUnit(unitId, { ...certPatch(r.csid.token), step: "done", status: "active", last_error: null, last_ok_at: now.toISOString() }, { productionToken: r.csid.token, productionSecret: r.csid.secret });
    lines.push({ step: "pcsid", ok: true, text: "Live certificate received" });
    lines.push({ step: "done", ok: true, text: "Connected" });
  }
  return { ok: true, unit: await reload(), lines, needsOtp: false };
}

/** Renewal with a new key and CSR (PATCH /production/csids). 428 = ZATCA wants the compliance checks first. */
export async function renewUnit(store: ZatcaStore, unitId: string, input: OnboardInput): Promise<OnboardResult> {
  const now = input.now ?? new Date();
  const unit = await store.getUnit(unitId);
  if (!unit) return { ok: false, unit: null, lines: [], needsOtp: false, error: "Unit not found." };
  const otp = (input.otp ?? "").trim();
  if (!OTP_RE.test(otp)) return { ok: false, unit, lines: [], needsOtp: true, error: "Type the six-digit one-time code from Fatoora." };
  const secrets = await store.getSecrets(unitId);
  if (!secrets.productionToken || !secrets.productionSecret) return { ok: false, unit, lines: [], needsOtp: false, error: "The unit is not connected yet; connect it instead." };
  const lines: StepLine[] = [];
  const m = newMaterial(unit, input);
  lines.push({ step: "csr", ok: true, text: "New key and request created" });
  const a = await zatcaCall(unit.environment, "renew_csid", { body: { csr: csrForApi({ pem: m.csrPem, der: Buffer.alloc(0) }) }, otp, auth: { token: secrets.productionToken, secret: secrets.productionSecret } }, input.api);
  const csid = readCsid(a.body);
  const v = readValidation(a.body);
  await store.log({ op: "renew_csid", status: csid ? "ok" : "failed", httpStatus: a.status || null, durationMs: a.ms, error: csid ? null : a.networkError ?? firstError(v.errors, `HTTP ${a.status}`), summary: { environment: unit.environment, disposition: csid?.disposition ?? null } });
  const failed = async (error: string, errors?: ZatcaMessage[]): Promise<OnboardResult> => {
    await store.updateUnit(unitId, { last_error: error });
    return { ok: false, unit: await store.getUnit(unitId), lines, needsOtp: true, error, errors };
  };
  if (!csid) return failed(a.networkError ?? firstError(v.errors, `ZATCA answered ${a.status}.`), v.errors);

  let production = csid;
  if (a.status === 428 || csid.disposition === "NOT_COMPLIANT") {
    const ccert = certificateFromBinarySecurityToken(csid.token);
    const checks = await runComplianceChecks(store, unit, input.seller, m.privateKeyPem, ccert.pem, { token: csid.token, secret: csid.secret }, now, input.api);
    lines.push({ step: "checks", ok: checks.every((c) => c.passed), text: `${checks.filter((c) => c.passed).length} of ${checks.length} sample documents passed` });
    if (!checks.every((c) => c.passed)) return failed("The sample documents did not pass; renew again with a new code.", checks.find((c) => !c.passed)!.errors);
    if (!csid.requestId) return failed("ZATCA gave no request number for the renewal.");
    const p = await productionCsid(store, unit, csid.requestId, { token: csid.token, secret: csid.secret }, input.api);
    if (!p.csid) return failed(p.networkError ?? firstError(p.errors, "ZATCA refused the renewed certificate."), p.errors);
    production = p.csid;
    await store.updateUnit(unitId, { compliance_cert_pem: ccert.pem, compliance_request_id: csid.requestId, checks }, { complianceToken: csid.token, complianceSecret: csid.secret });
  }
  // The Developer Portal answers with its fixed test certificate (not for our key); then the old key and the compliance
  // certificate that matches it stay, and only the API credentials change.
  const ownKey = certificateFromBinarySecurityToken(production.token).publicKeyDer.equals(m.publicKeyDer);
  const keyPatch = ownKey || production !== csid ? m.patch : {};
  await store.updateUnit(unitId, { ...keyPatch, ...certPatch(production.token), status: "active", step: "done", last_error: null, last_ok_at: now.toISOString() }, {
    ...(ownKey || production !== csid ? { privateKeyPem: m.privateKeyPem } : {}), productionToken: production.token, productionSecret: production.secret,
  });
  lines.push({ step: "done", ok: true, text: "Certificate renewed" });
  return { ok: true, unit: await store.getUnit(unitId), lines, needsOtp: false };
}
