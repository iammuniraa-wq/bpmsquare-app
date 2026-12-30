// ZATCA Developer Portal sandbox, end to end through OUR server code (design 13.2, slice S5).
//
//   ZATCA_E2E=1 npx vitest run scripts/zatca-sandbox-e2e
//
// Runs the real onboarding (onboard.ts), chain (chain.ts) and submission (submit.ts) code against the developer-portal
// sandbox with ZATCA's dummy data (VAT 399999999900003, OTP 123345), keeping the records in the memory store instead of
// a database. No client data. Raw outcomes go to docs/design/zatca-oas/probe/e2e-<run>/ (untracked); tokens, secrets
// and the key are never written or printed.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { EinvoiceSeller } from "../src/lib/einvoicing/rules";
import { zatcaCall, documentBody } from "../src/lib/einvoicing/zatca/api";
import { appendWithRetry, prepareDocument } from "../src/lib/einvoicing/zatca/chain";
import { MemoryStore } from "../src/lib/einvoicing/zatca/memoryStore";
import { renewUnit, runOnboarding } from "../src/lib/einvoicing/zatca/onboard";
import { sampleSnapshot, type SampleKind } from "../src/lib/einvoicing/zatca/samples";
import { submitDocument, type SubmitResult } from "../src/lib/einvoicing/zatca/submit";
import type { UnitRow } from "../src/lib/einvoicing/zatca/types";

export const SANDBOX_SELLER: EinvoiceSeller = {
  key: "e2e-seller",
  name: "Maximum Speed Tech Supply LTD",
  name_ar: "شركة توريد التكنولوجيا بأقصى سرعة المحدودة",
  vat_number: "399999999900003",
  crn: "1010010000",
  address: { building_number: "2322", street: "Prince Sultan", district: "Al-Murabba", city: "Riyadh", postal_code: "23333", country: "SA" },
};
const OTP = "123345";

export type E2eStep = { name: string; pass: boolean; detail: string; observation?: boolean };

export async function runSandboxE2e(): Promise<{ steps: E2eStep[]; outDir: string }> {
  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = join(__dirname, "..", "docs", "design", "zatca-oas", "probe", `e2e-${runId}`);
  mkdirSync(outDir, { recursive: true });
  const steps: E2eStep[] = [];
  const add = (s: E2eStep) => {
    steps.push(s);
    process.stdout.write(`${s.pass ? "PASS" : s.observation ? "NOTE" : "FAIL"}  ${s.name}: ${s.detail}\n`);
  };
  const words = (r: SubmitResult) => [`${r.status} (HTTP ${r.httpStatus ?? "-"})`, ...r.warnings.map((w) => `warning ${w.code}`), ...r.errors.map((e) => `error ${e.code}: ${e.message}`)].join("; ");

  const store = new MemoryStore();
  const unit0 = store.addUnit({ sellerKey: SANDBOX_SELLER.key, environment: "sandbox", invoiceTypes: "1100" });
  const onboard = await runOnboarding(store, unit0.id, { otp: OTP, seller: SANDBOX_SELLER, organizationUnit: "Riyadh Branch" });
  add({ name: "onboarding", pass: onboard.ok, detail: onboard.ok ? onboard.lines.map((l) => l.text).join(" > ") : `${onboard.error}` });
  if (!onboard.ok) return finish();

  let n = 0;
  const send = async (kind: SampleKind, invoiceId: string = randomUUID(), tamper?: (xml: string) => string): Promise<{ result: SubmitResult; invoiceId: string; icv: number }> => {
    const unit = (await store.getUnit(unit0.id)) as UnitRow;
    const secrets = await store.getSecrets(unit.id);
    const snap = sampleSnapshot(kind, SANDBOX_SELLER, new Date(), ++n + 500);
    const { icv: _icv, previousHash: _pih, ...base } = snap;
    const appended = await appendWithRetry(store, unit, invoiceId, (head) => prepareDocument(base, unit, secrets, head, new Date()));
    if (tamper) {
      const d = store.documents.get(appended.id)!;
      store.documents.set(appended.id, { ...d, xml_signed: tamper(d.xml_signed) });
    }
    const result = await submitDocument(store, appended.id);
    const d = store.documents.get(appended.id)!;
    writeFileSync(join(outDir, `${String(appended.icv).padStart(3, "0")}-${kind}.xml`), d.xml_signed);
    if (d.xml_cleared) writeFileSync(join(outDir, `${String(appended.icv).padStart(3, "0")}-${kind}.cleared.xml`), d.xml_cleared);
    return { result, invoiceId, icv: appended.icv };
  };

  for (const kind of ["standard", "standard_credit", "standard_debit"] as SampleKind[]) {
    const { result, icv } = await send(kind);
    const doc = [...store.documents.values()].find((d) => d.icv === icv)!;
    const stamped = !!doc.xml_cleared && doc.qr !== null && doc.xml_cleared.includes(doc.qr);
    add({ name: `clearance ${kind} (counter ${icv})`, pass: result.status === "cleared" && stamped, detail: `${words(result)}; ZATCA QR taken: ${stamped}` });
  }
  for (const kind of ["simplified", "simplified_credit", "simplified_debit"] as SampleKind[]) {
    const { result, icv } = await send(kind);
    const onlyExpected = result.warnings.every((w) => w.code === "certificate-issuer-name");
    add({ name: `reporting ${kind} (counter ${icv})`, pass: result.status === "reported" && onlyExpected, detail: words(result) });
  }

  // A broken document (its signature replaced, so the QR no longer matches) must be rejected with codes ...
  const earlier = [...store.documents.values()].find((d) => d.icv === 6)!;
  const otherSig = earlier.xml_signed.match(/<ds:SignatureValue>([^<]*)<\/ds:SignatureValue>/)![1];
  const broken = await send("simplified", randomUUID(), (xml) => xml.replace(/<ds:SignatureValue>[^<]*<\/ds:SignatureValue>/, `<ds:SignatureValue>${otherSig}</ds:SignatureValue>`));
  add({ name: `rejection (counter ${broken.icv})`, pass: broken.result.status === "rejected" && broken.result.errors.some((e) => !!e.code), detail: words(broken.result) });
  // ... and the corrected invoice is a NEW document chained on the rejected one's hash.
  const corrected = await send("simplified", broken.invoiceId);
  const rejectedDoc = [...store.documents.values()].find((d) => d.icv === broken.icv)!;
  const correctedDoc = [...store.documents.values()].find((d) => d.icv === corrected.icv)!;
  add({
    name: `corrected document chained on the rejected one (counter ${corrected.icv})`,
    pass: corrected.result.status === "reported" && correctedDoc.pih === rejectedDoc.invoice_hash && rejectedDoc.superseded_by === correctedDoc.id,
    detail: `${words(corrected.result)}; previous hash = rejected document's hash: ${correctedDoc.pih === rejectedDoc.invoice_hash}`,
  });

  // Duplicate submission: the same stored bytes again.
  store.documents.set(correctedDoc.id, { ...store.documents.get(correctedDoc.id)!, status: "prepared" });
  const dup = await submitDocument(store, correctedDoc.id);
  add({ name: "duplicate reporting of the same document", pass: dup.status === "reported", detail: `${words(dup)} (read as the earlier success)` });
  const firstStd = [...store.documents.values()].find((d) => d.icv === 1)!;
  store.documents.set(firstStd.id, { ...firstStd, status: "prepared" });
  const dupClear = await submitDocument(store, firstStd.id);
  add({ name: "duplicate clearance of the same document", pass: dupClear.status === "cleared", detail: words(dupClear) });

  // Clearance-off (303) cannot be switched on in the sandbox; Clearance-Status 0 on the clearance call is the nearest probe.
  {
    const unit = (await store.getUnit(unit0.id))!;
    const secrets = await store.getSecrets(unit.id);
    const a = await zatcaCall("sandbox", "clearance", { body: documentBody({ invoiceHash: firstStd.invoice_hash, uuid: firstStd.uuid, xml: firstStd.xml_signed }), auth: { token: secrets.productionToken!, secret: secrets.productionSecret! }, clearanceStatus: "0" });
    writeFileSync(join(outDir, "clearance-status-0.response.json"), JSON.stringify({ status: a.status, body: a.body }, null, 2));
    add({ name: "clearance with Clearance-Status 0", pass: true, observation: true, detail: `HTTP ${a.status} ${JSON.stringify(a.body ?? {}).slice(0, 160)}` });
  }

  // A chain that starts above counter 1 (a workspace that issued E1 invoices before connecting).
  {
    const s2 = new MemoryStore();
    const u2 = s2.addUnit({ sellerKey: "e2e-above-one", environment: "sandbox", invoiceTypes: "1100" });
    s2.counters.set("e2e-above-one", 41);
    const ob = await runOnboarding(s2, u2.id, { otp: OTP, seller: SANDBOX_SELLER });
    if (ob.ok) {
      const unit = (await s2.getUnit(u2.id))!;
      const secrets = await s2.getSecrets(u2.id);
      const { icv: _i, previousHash: _p, ...base } = sampleSnapshot("standard", SANDBOX_SELLER, new Date(), 900);
      const ap = await appendWithRetry(s2, unit, randomUUID(), (head) => prepareDocument(base, unit, secrets, head, new Date()));
      const r = await submitDocument(s2, ap.id);
      add({ name: `chain starting at counter ${ap.icv}`, pass: r.status === "cleared", detail: words(r) });
    } else {
      add({ name: "chain starting above 1", pass: false, detail: `onboarding failed: ${ob.error}` });
    }
  }

  // Renewal with a new key and CSR, then one more document on the renewed unit.
  const renewed = await renewUnit(store, unit0.id, { otp: OTP, seller: SANDBOX_SELLER, organizationUnit: "Riyadh Branch" });
  add({ name: "renewal", pass: renewed.ok, detail: renewed.ok ? renewed.lines.map((l) => l.text).join(" > ") : `${renewed.error}` });
  if (renewed.ok) {
    const after = await send("standard");
    add({ name: `clearance after renewal (counter ${after.icv})`, pass: after.result.status === "cleared", detail: words(after.result) });
  }

  return finish();

  function finish() {
    const logs = store.logs.map((l) => `${l.op} ${l.status} HTTP ${l.httpStatus ?? "-"} ${l.durationMs} ms${l.error ? ` ${l.error}` : ""}`);
    const report = [`# ZATCA sandbox end to end ${runId}`, "", ...steps.map((s) => `- ${s.pass ? "PASS" : s.observation ? "NOTE" : "FAIL"} ${s.name}: ${s.detail}`), "", "## Calls", "", ...logs.map((l) => `- ${l}`), ""];
    writeFileSync(join(outDir, "report.md"), report.join("\n"));
    const leaked = JSON.stringify(store.logs).match(/PRIVATE KEY|123345/);
    if (leaked) steps.push({ name: "no secret in the call log", pass: false, detail: "a secret reached the log" });
    return { steps, outDir };
  }
}
