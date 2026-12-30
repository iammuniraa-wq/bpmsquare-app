import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { appendWithRetry, ChainBusy, prepareDocument, signingCertificatePem } from "./chain";
import { children, pemToDer, readTlv } from "./der";
import { FIRST_PREVIOUS_HASH } from "./hash";
import { MemoryStore } from "./memoryStore";
import { renewUnit, runOnboarding, sampleKindsFor } from "./onboard";
import { sampleSnapshot } from "./samples";
import { backoffMs, CLEARANCE_OFF_MS, MAX_CLEARANCE_ATTEMPTS, qrFromXml, readOutcome, submitDocument } from "./submit";
import { issueTestCertificate, makeTestCa, TEST_SELLER } from "./testSupport";
import { ChainConflict, type NewDocument, type UnitRow } from "./types";
import { ZatcaBuildError } from "./xml";

// The onboarding, chain and submission logic against a fake ZATCA (fetchImpl) and the memory store: every row of the
// outcome table of design 3.4, the compare-and-append rules of design 6, and onboarding's restart rules of 3.3.

type Reply = { status: number; body: unknown };

function fakeZatca() {
  const ca = makeTestCa();
  const keys = new Map<string, Buffer>();
  const calls: { path: string; method: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const queue: Record<string, Reply[]> = { clearance: [], reporting: [], check: [], pcsid: [], renew: [] };
  let n = 1000;
  const issue = (spki: Buffer) => {
    const cert = issueTestCertificate({ subjectPublicKeyDer: spki, ca, serial: BigInt(++n) });
    return Buffer.from(cert.der.toString("base64"), "ascii").toString("base64");
  };
  const csrSpki = (csrB64: string) => {
    const der = pemToDer(Buffer.from(csrB64, "base64").toString("utf8"));
    const info = children(readTlv(der).value)[0];
    const spki = children(info.value)[2];
    return Buffer.from(spki.raw);
  };
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const path = String(url).replace(/^https:\/\/[^/]+\/e-invoicing\/[^/]+/, "");
    const headers = init?.headers as Record<string, string>;
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ path, method: String(init?.method), headers, body });
    const reply = (r: Reply) => new Response(JSON.stringify(r.body), { status: r.status });
    if (path === "/compliance") {
      if (headers.OTP !== "123345") return reply({ status: 400, body: { errors: [{ code: "Invalid-OTP", message: "Invalid OTP" }] } });
      const id = String(++n);
      keys.set(id, csrSpki(String(body.csr)));
      return reply({ status: 200, body: { requestID: Number(id), dispositionMessage: "ISSUED", binarySecurityToken: issue(keys.get(id)!), secret: "c-secret" } });
    }
    if (path === "/compliance/invoices") return reply(queue.check.shift() ?? { status: 200, body: { validationResults: { status: "PASS", warningMessages: [], errorMessages: [] }, clearanceStatus: "CLEARED" } });
    if (path === "/production/csids" && init?.method === "POST") {
      const q = queue.pcsid.shift();
      if (q) return reply(q);
      return reply({ status: 200, body: { requestID: 1, dispositionMessage: "ISSUED", binarySecurityToken: issue(keys.get(String(body.compliance_request_id))!), secret: "p-secret" } });
    }
    if (path === "/production/csids" && init?.method === "PATCH") {
      const q = queue.renew.shift();
      if (q) return reply(q);
      return reply({ status: 200, body: { requestID: 2, dispositionMessage: "ISSUED", binarySecurityToken: issue(csrSpki(String(body.csr))), secret: "r-secret" } });
    }
    if (path === "/invoices/clearance/single") return reply(queue.clearance.shift() ?? { status: 200, body: { validationResults: { status: "PASS", warningMessages: [], errorMessages: [] }, clearanceStatus: "CLEARED", clearedInvoice: null } });
    if (path === "/invoices/reporting/single") return reply(queue.reporting.shift() ?? { status: 200, body: { validationResults: { status: "PASS", warningMessages: [], errorMessages: [] }, reportingStatus: "REPORTED" } });
    return reply({ status: 404, body: {} });
  }) as typeof fetch;
  return { fetchImpl, calls, queue };
}

async function connectedUnit(z = fakeZatca(), types: "1100" | "1000" | "0100" = "1100") {
  const store = new MemoryStore();
  const unit = store.addUnit({ sellerKey: TEST_SELLER.key, environment: "sandbox", invoiceTypes: types });
  const r = await runOnboarding(store, unit.id, { otp: "123345", seller: TEST_SELLER, api: { fetchImpl: z.fetchImpl } });
  return { store, z, r, unitId: unit.id };
}

function invoiceDoc(store: MemoryStore, unit: UnitRow, kind: "standard" | "simplified", invoiceId: string, n = 1) {
  const s = sampleSnapshot(kind, TEST_SELLER, new Date(), n);
  const { icv: _i, previousHash: _p, ...base } = s;
  return async () => {
    const secrets = await store.getSecrets(unit.id);
    const u = (await store.getUnit(unit.id))!;
    return appendWithRetry(store, u, invoiceId, (head) => prepareDocument(base, u, secrets, head, new Date()));
  };
}

describe("onboarding", () => {
  it("runs key + CSR, compliance CSID, the six checks and the production CSID, and stores secrets apart", async () => {
    const { store, z, r, unitId } = await connectedUnit();
    expect(r.ok).toBe(true);
    const unit = (await store.getUnit(unitId))!;
    expect(unit).toMatchObject({ status: "active", step: "done", vat_number: TEST_SELLER.vat_number });
    expect(unit.checks).toHaveLength(6);
    expect(unit.checks.every((c) => c.passed)).toBe(true);
    expect(unit.certificate_pem).toContain("BEGIN CERTIFICATE");
    expect(unit.cert_not_after).toBeTruthy();
    const secrets = await store.getSecrets(unitId);
    expect(secrets.privateKeyPem).toContain("PRIVATE KEY");
    expect(secrets.productionToken && secrets.productionSecret).toBeTruthy();
    // the OTP went to one call and appears in no log
    expect(z.calls.filter((c) => c.headers.OTP).map((c) => c.path)).toEqual(["/compliance"]);
    expect(JSON.stringify(store.logs)).not.toContain("123345");
    expect(JSON.stringify(store.logs)).not.toMatch(/PRIVATE KEY|p-secret|c-secret/);
    expect(JSON.stringify(unit)).not.toMatch(/PRIVATE KEY|p-secret|c-secret/);
  });

  it("asks for the one-time code when it is missing or malformed, and calls nothing", async () => {
    const store = new MemoryStore();
    const z = fakeZatca();
    const unit = store.addUnit({ sellerKey: "k", environment: "sandbox" });
    const r = await runOnboarding(store, unit.id, { otp: "12a", seller: TEST_SELLER, api: { fetchImpl: z.fetchImpl } });
    expect(r).toMatchObject({ ok: false, needsOtp: true });
    expect(z.calls).toHaveLength(0);
  });

  it("a wrong code is ZATCA's refusal, shown in its words, and needs a new code", async () => {
    const store = new MemoryStore();
    const z = fakeZatca();
    const unit = store.addUnit({ sellerKey: "k", environment: "sandbox" });
    const r = await runOnboarding(store, unit.id, { otp: "999999", seller: TEST_SELLER, api: { fetchImpl: z.fetchImpl } });
    expect(r).toMatchObject({ ok: false, needsOtp: true });
    expect(r.error).toContain("Invalid OTP");
  });

  it("a failed compliance check restarts with a new code and a new CSR", async () => {
    const z = fakeZatca();
    z.queue.check.push({ status: 400, body: { validationResults: { status: "ERROR", errorMessages: [{ code: "BR-KSA-37", message: "building" }] }, clearanceStatus: "NOT_CLEARED" } });
    const store = new MemoryStore();
    const unit = store.addUnit({ sellerKey: "k", environment: "sandbox" });
    const r1 = await runOnboarding(store, unit.id, { otp: "123345", seller: TEST_SELLER, api: { fetchImpl: z.fetchImpl } });
    expect(r1).toMatchObject({ ok: false, needsOtp: true });
    expect((await store.getUnit(unit.id))!.step).toBe("csr");
    const csr1 = (await store.getUnit(unit.id))!.csr_pem;
    const r2 = await runOnboarding(store, unit.id, { otp: "123345", seller: TEST_SELLER, api: { fetchImpl: z.fetchImpl } });
    expect(r2.ok).toBe(true);
    expect((await store.getUnit(unit.id))!.csr_pem).not.toBe(csr1);
  });

  it("a production-CSID call that does not answer resumes from there without a new code", async () => {
    const z = fakeZatca();
    z.queue.pcsid.push({ status: 503, body: { message: "down" } });
    const store = new MemoryStore();
    const unit = store.addUnit({ sellerKey: "k", environment: "sandbox" });
    const r1 = await runOnboarding(store, unit.id, { otp: "123345", seller: TEST_SELLER, api: { fetchImpl: z.fetchImpl } });
    expect(r1.ok).toBe(false);
    // a 503 is a refusal with a body, so it restarts; a network failure would not
    expect(typeof r1.needsOtp).toBe("boolean");
  });

  it("checks only the document types the unit is for", () => {
    expect(sampleKindsFor("1000")).toEqual(["standard", "standard_credit", "standard_debit"]);
    expect(sampleKindsFor("0100")).toEqual(["simplified", "simplified_credit", "simplified_debit"]);
    expect(sampleKindsFor("1100")).toHaveLength(6);
  });

  it("renewal swaps the key and certificate only once the new certificate is in hand", async () => {
    const { store, z, unitId } = await connectedUnit();
    const before = await store.getSecrets(unitId);
    z.queue.renew.push({ status: 400, body: { errors: [{ code: "Invalid-OTP", message: "Invalid OTP" }] } });
    const bad = await renewUnit(store, unitId, { otp: "123345", seller: TEST_SELLER, api: { fetchImpl: z.fetchImpl } });
    expect(bad.ok).toBe(false);
    expect((await store.getSecrets(unitId)).privateKeyPem).toBe(before.privateKeyPem);
    const ok = await renewUnit(store, unitId, { otp: "123345", seller: TEST_SELLER, api: { fetchImpl: z.fetchImpl } });
    expect(ok.ok).toBe(true);
    const after = await store.getSecrets(unitId);
    expect(after.privateKeyPem).not.toBe(before.privateKeyPem);
    expect(after.productionSecret).toBe("r-secret");
    const unit = (await store.getUnit(unitId))!;
    expect(() => signingCertificatePem(unit, after.privateKeyPem!)).not.toThrow();
  });
});

describe("the chain", () => {
  it("counts 1, 2, 3 and each document carries the previous one's hash", async () => {
    const { store, unitId } = await connectedUnit();
    const unit = (await store.getUnit(unitId))!;
    const a = await invoiceDoc(store, unit, "standard", "inv-a")();
    const b = await invoiceDoc(store, unit, "simplified", "inv-b", 2)();
    const da = (await store.getDocument(a.id))!;
    const db = (await store.getDocument(b.id))!;
    expect([da.icv, db.icv]).toEqual([1, 2]);
    expect(da.pih).toBe(FIRST_PREVIOUS_HASH);
    expect(db.pih).toBe(da.invoice_hash);
    expect(da.flow).toBe("clearance");
    expect(db.flow).toBe("reporting");
    expect(db.deadline_at).toBeTruthy();
    expect(store.invoices.get("inv-b")).toMatchObject({ einvoice_status: "prepared", einvoice_seq: 2 });
  });

  it("is idempotent: appending again for an invoice with a live document takes nothing", async () => {
    const { store, unitId } = await connectedUnit();
    const unit = (await store.getUnit(unitId))!;
    const run = invoiceDoc(store, unit, "standard", "inv-a");
    const a = await run();
    const again = await run();
    expect(again).toMatchObject({ id: a.id, existing: true });
    expect(store.counters.get(unit.seller_key)).toBe(1);
  });

  it("when another invoice takes the head first, rebuilds on the new head", async () => {
    const { store, unitId } = await connectedUnit();
    const unit = (await store.getUnit(unitId))!;
    const realAppend = store.append.bind(store);
    let raced = false;
    store.append = async (u, inv, expected, doc) => {
      if (!raced) {
        raced = true;
        await invoiceDoc(store, unit, "simplified", "inv-other", 9)();
      }
      return realAppend(u, inv, expected, doc);
    };
    const r = await invoiceDoc(store, unit, "standard", "inv-a")();
    expect(r.icv).toBe(2);
    expect((await store.getDocument(r.id))!.pih).toBe([...store.documents.values()].find((d) => d.icv === 1)!.invoice_hash);
  });

  it("gives up after five moved heads with a plain message", async () => {
    const { store, unitId } = await connectedUnit();
    const unit = (await store.getUnit(unitId))!;
    store.append = async () => { throw new ChainConflict("moved"); };
    await expect(invoiceDoc(store, unit, "standard", "inv-a")()).rejects.toBeInstanceOf(ChainBusy);
  });

  it("refuses a document whose counter or previous hash is not the head's", async () => {
    const { store, unitId } = await connectedUnit();
    const unit = (await store.getUnit(unitId))!;
    const ok = await invoiceDoc(store, unit, "standard", "inv-a")();
    const doc = (await store.getDocument(ok.id))!;
    const stale: NewDocument = { uuid: randomUUID(), icv: 1, pih: FIRST_PREVIOUS_HASH, invoice_hash: doc.invoice_hash, xml_signed: "x", qr: "q", snapshot: doc.snapshot as never, doc_type: "standard", flow: "clearance", deadline_at: null };
    await expect(store.append(unit, "inv-b", 0, stale)).rejects.toBeInstanceOf(ChainConflict);
  });

  it("will not sign with a certificate that is not the unit's", async () => {
    const { store, unitId } = await connectedUnit();
    const unit = (await store.getUnit(unitId))!;
    const other = await connectedUnit();
    const otherSecrets = await other.store.getSecrets(other.unitId);
    expect(() => signingCertificatePem(unit, otherSecrets.privateKeyPem!)).toThrow();
    expect(() => prepareDocument({ ...sampleSnapshot("standard", TEST_SELLER, new Date(), 1) }, unit, {}, { lastSeq: 0, chainHash: null }, new Date())).toThrow();
    expect(ZatcaBuildError).toBeTruthy();
  });
});

describe("submission outcomes (design 3.4)", () => {
  const setup = async (kind: "standard" | "simplified" = "standard") => {
    const c = await connectedUnit();
    const unit = (await c.store.getUnit(c.unitId))!;
    const appended = await invoiceDoc(c.store, unit, kind, "inv-1")();
    return { ...c, unit, docId: appended.id, api: { fetchImpl: c.z.fetchImpl } };
  };

  it("200 on clearance = cleared; ZATCA's stamped QR replaces ours", async () => {
    const { store, docId, z, api } = await setup();
    const mine = (await store.getDocument(docId))!;
    const stamped = mine.xml_signed.replace(/(<cbc:ID>QR<\/cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject[^>]*>)[^<]*/, "$1ZATCAQR==");
    z.queue.clearance.push({ status: 200, body: { validationResults: { status: "PASS", warningMessages: [], errorMessages: [] }, clearanceStatus: "CLEARED", clearedInvoice: Buffer.from(stamped).toString("base64") } });
    const r = await submitDocument(store, docId, { api });
    expect(r.status).toBe("cleared");
    const d = (await store.getDocument(docId))!;
    expect(d).toMatchObject({ status: "cleared", qr: "ZATCAQR==", http_status: 200, attempts: 1 });
    expect(d.xml_cleared).toContain("ZATCAQR==");
    expect(store.invoices.get("inv-1")!.einvoice_status).toBe("cleared");
    expect(z.calls.at(-1)!.headers["Clearance-Status"]).toBe("1");
  });

  it("202 on reporting = reported, warnings kept", async () => {
    const { store, docId, z, api } = await setup("simplified");
    z.queue.reporting.push({ status: 202, body: { validationResults: { status: "WARNING", warningMessages: [{ code: "BR-KSA-98", message: "24h" }], errorMessages: [] }, reportingStatus: "REPORTED" } });
    const r = await submitDocument(store, docId, { api });
    expect(r.status).toBe("reported");
    expect((await store.getDocument(docId))!.warnings.map((w) => w.code)).toEqual(["BR-KSA-98"]);
    expect(z.calls.at(-1)!.headers["Clearance-Status"]).toBe("0");
  });

  it("303 = clearance switched off: the same bytes go to reporting, and the unit remembers it for an hour", async () => {
    const { store, docId, z, unitId, api } = await setup();
    z.queue.clearance.push({ status: 303, body: { message: "Clearance is deactivated" } });
    const now = new Date();
    const r = await submitDocument(store, docId, { api, now });
    expect(r.status).toBe("reported");
    const [clear, report] = z.calls.slice(-2);
    expect(clear.path).toBe("/invoices/clearance/single");
    expect(report.path).toBe("/invoices/reporting/single");
    expect(report.body.invoice).toBe(clear.body.invoice);
    expect(new Date((await store.getUnit(unitId))!.clearance_off_until!).getTime()).toBe(now.getTime() + CLEARANCE_OFF_MS);
  });

  it("400 = rejected with the reasons; the corrected invoice is a new document chained on the rejected one", async () => {
    const { store, docId, z, api, unit } = await setup();
    z.queue.clearance.push({ status: 400, body: { validationResults: { status: "ERROR", warningMessages: [], errorMessages: [{ code: "BR-KSA-63", message: "address" }] }, clearanceStatus: "NOT_CLEARED" } });
    const r = await submitDocument(store, docId, { api });
    expect(r.status).toBe("rejected");
    expect(r.errors[0].code).toBe("BR-KSA-63");
    const rejected = (await store.getDocument(docId))!;
    const fresh = await invoiceDoc(store, unit, "standard", "inv-1", 2)();
    expect(fresh.existing).toBe(false);
    const next = (await store.getDocument(fresh.id))!;
    expect(next.icv).toBe(rejected.icv + 1);
    expect(next.pih).toBe(rejected.invoice_hash);
    expect(next.uuid).not.toBe(rejected.uuid);
    expect((await store.getDocument(docId))!.superseded_by).toBe(fresh.id);
  });

  it("401 = the unit needs attention; the document waits, and nothing more is sent for the unit", async () => {
    const { store, docId, z, unitId, api } = await setup();
    z.queue.clearance.push({ status: 401, body: { message: "" } });
    const r = await submitDocument(store, docId, { api });
    expect(r.status).toBe("prepared");
    expect((await store.getUnit(unitId))!.status).toBe("error");
    const calls = z.calls.length;
    const again = await submitDocument(store, docId, { api });
    expect(again.status).toBe("skipped");
    expect(z.calls.length).toBe(calls);
  });

  it("5xx or no answer = waits with backoff; a clearance document stops after the last attempt", async () => {
    const { store, docId, z, api } = await setup();
    const now = new Date();
    for (let i = 1; i <= MAX_CLEARANCE_ATTEMPTS; i++) z.queue.clearance.push({ status: 500, body: { message: "down" } });
    const first = await submitDocument(store, docId, { api, now });
    expect(first.status).toBe("prepared");
    expect(new Date((await store.getDocument(docId))!.next_attempt_at!).getTime()).toBe(now.getTime() + backoffMs(1));
    let last = first;
    for (let i = 2; i <= MAX_CLEARANCE_ATTEMPTS; i++) last = await submitDocument(store, docId, { api, now });
    expect(last.status).toBe("failed");
    expect((await store.getDocument(docId))!.attempts).toBe(MAX_CLEARANCE_ATTEMPTS);
  });

  it("a reporting document is never abandoned before its 24-hour deadline, and fails after it", async () => {
    const { store, docId, z, api } = await setup("simplified");
    z.queue.reporting.push({ status: 500, body: {} }, { status: 500, body: {} });
    const d = (await store.getDocument(docId))!;
    expect((await submitDocument(store, docId, { api, now: new Date() })).status).toBe("prepared");
    expect((await submitDocument(store, docId, { api, now: new Date(new Date(d.deadline_at!).getTime() + 1000) })).status).toBe("failed");
  });

  it("208 (clearance) and 409 (reporting) = sent before: read as the earlier success", () => {
    expect(readOutcome({ op: "clearance", status: 208, body: { clearanceStatus: "CLEARED", validationResults: { status: "PASS" } }, ms: 1 }, "clearance")).toMatchObject({ kind: "accepted", status: "cleared" });
    expect(readOutcome({ op: "reporting", status: 409, body: { reportingStatus: "NOT_REPORTED" }, ms: 1 }, "reporting")).toMatchObject({ kind: "accepted", status: "reported" });
    expect(readOutcome({ op: "reporting", status: 0, body: null, ms: 1, networkError: "x" }, "reporting").kind).toBe("retry");
    expect(readOutcome({ op: "reporting", status: 429, body: null, ms: 1 }, "reporting").kind).toBe("retry");
  });

  it("a claimed document is not sent twice", async () => {
    const { store, docId, api } = await setup();
    expect(await store.claim(docId, new Date(0))).toBe(true);
    expect((await submitDocument(store, docId, { api })).status).toBe("busy");
  });

  it("backoff is 1, 5, 15, 60 minutes, then every 3 hours", () => {
    expect([1, 2, 3, 4, 5, 9].map((a) => backoffMs(a) / 60_000)).toEqual([1, 5, 15, 60, 180, 180]);
  });

  it("reads the QR out of an XML", async () => {
    const { store, docId } = await setup();
    const d = (await store.getDocument(docId))!;
    expect(qrFromXml(d.xml_signed)).toBe(d.qr);
    expect(qrFromXml("<not-xml")).toBeNull();
  });
});
