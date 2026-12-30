// ZATCA Developer Portal sandbox probe (design slice S0, reused by S5's end-to-end run).
//
//   npx jiti scripts/zatca-sandbox-probe.ts
//
// Talks ONLY to the developer-portal sandbox with ZATCA's dummy data (VAT 399999999900003, OTP 123345): creates a key and
// CSR with our own code, gets a compliance CSID, sends the six compliance documents, gets a production CSID, then clears
// three standard documents and reports three simplified ones. No client data, no database.
// Raw responses are written under docs/design/zatca-oas/probe/<run>/ (untracked). Tokens and secrets are masked in the
// files and never printed: they are dummy sandbox values, but they are credentials all the same.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { certificateFromBinarySecurityToken } from "../src/lib/einvoicing/zatca/cert";
import { buildCsr, csrForApi, egsSerialNumber, generateUnitKeyPair, unitCommonName } from "../src/lib/einvoicing/zatca/csr";
import { zatcaEnv } from "../src/lib/einvoicing/zatca/env";
import { SAMPLE_KINDS, sampleSnapshot, signChain, type SampleKind } from "../src/lib/einvoicing/zatca/samples";
import type { EinvoiceSeller } from "../src/lib/einvoicing/rules";

const ENV = zatcaEnv("sandbox");
const OTP = "123345";
const SELLER: EinvoiceSeller = {
  key: "probe",
  name: "Maximum Speed Tech Supply LTD",
  name_ar: "شركة توريد التكنولوجيا بأقصى سرعة المحدودة",
  vat_number: "399999999900003",
  crn: "1010010000",
  address: { building_number: "2322", street: "Prince Sultan", district: "Al-Murabba", city: "Riyadh", postal_code: "23333", country: "SA" },
};

const runId = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = join(__dirname, "..", "docs", "design", "zatca-oas", "probe", runId);
mkdirSync(outDir, { recursive: true });

const SECRET_KEYS = new Set(["binarySecurityToken", "secret"]);
const mask = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(mask);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, SECRET_KEYS.has(k) && typeof x === "string" ? `<masked ${x.length} chars>` : mask(x)]));
  }
  return v;
};

type Call = { status: number; body: Record<string, unknown> | null; text: string; ms: number };

async function call(name: string, method: "POST" | "PATCH", path: string, headers: Record<string, string>, body: unknown): Promise<Call> {
  const t0 = Date.now();
  const res = await fetch(`${ENV.baseUrl}${path}`, {
    method,
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
    headers: { "Accept-Version": "V2", "Content-Type": "application/json", Accept: "application/json", "Accept-Language": "en", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  const ms = Date.now() - t0;
  writeFileSync(join(outDir, `${name}.response.json`), JSON.stringify({ status: res.status, ms, body: json ? mask(json) : text }, null, 2) + "\n");
  return { status: res.status, body: json, text, ms };
}

const basic = (token: string, secret: string) => `Basic ${Buffer.from(`${token}:${secret}`).toString("base64")}`;

function summary(c: Call): string {
  const v = (c.body?.validationResults ?? {}) as Record<string, unknown>;
  const msgs = (k: string) => ((v[k] as { code?: string; message?: string }[] | undefined) ?? []).map((m) => `${m.code}: ${m.message}`);
  const status = c.body?.clearanceStatus ?? c.body?.reportingStatus ?? c.body?.dispositionMessage ?? "";
  const lines = [`HTTP ${c.status} ${String(v.status ?? "")} ${String(status)} (${c.ms} ms)`];
  for (const m of msgs("warningMessages")) lines.push(`  warning ${m}`);
  for (const m of msgs("errorMessages")) lines.push(`  error   ${m}`);
  if (!c.body) lines.push(`  body: ${c.text.slice(0, 300)}`);
  else if (c.status >= 400 && !c.body.validationResults) lines.push(`  body: ${JSON.stringify(mask(c.body)).slice(0, 500)}`);
  return lines.join("\n");
}

async function main() {
  const report: string[] = [`# ZATCA sandbox probe ${runId}`, `base ${ENV.baseUrl}`, `template ${ENV.csrTemplateName}`, ""];
  const log = (s: string) => {
    report.push(s);
    process.stdout.write(`${s}\n`);
  };

  const kp = generateUnitKeyPair();
  const csr = buildCsr(
    {
      environment: "sandbox",
      commonName: unitCommonName("Probe"),
      organizationName: SELLER.name!,
      organizationUnit: "Riyadh Branch",
      egsSerial: egsSerialNumber("0.1"),
      vatNumber: SELLER.vat_number!,
      invoiceTypes: "1100",
      location: "RRRD2929",
      industry: "Supply activities",
    },
    kp.privateKeyPem,
  );
  writeFileSync(join(outDir, "csr.pem"), csr.pem);

  const ccsid = await call("1-compliance-csid", "POST", "/compliance", { OTP }, { csr: csrForApi(csr) });
  log(`compliance CSID: ${summary(ccsid)}`);
  const cToken = ccsid.body?.binarySecurityToken as string | undefined;
  const cSecret = ccsid.body?.secret as string | undefined;
  const requestId = ccsid.body?.requestID;
  if (!cToken || !cSecret) throw new Error("No compliance CSID; stopping");
  const cCert = certificateFromBinarySecurityToken(cToken);
  log(`  certificate issuer "${cCert.issuerName}", valid to ${cCert.validTo.toISOString()}`);
  writeFileSync(join(outDir, "compliance-certificate.pem"), cCert.pem);

  const now = new Date();
  const kinds: SampleKind[] = SAMPLE_KINDS;
  const snaps = kinds.map((k, i) => sampleSnapshot(k, SELLER, now, i + 1));
  const chain = signChain(snaps, { privateKeyPem: kp.privateKeyPem, certificate: cCert.pem }, { lastIcv: 0, lastHash: null }, now);
  for (const [i, d] of chain.documents.entries()) {
    writeFileSync(join(outDir, `2-compliance-${kinds[i]}.xml`), d.xml);
    const r = await call(`2-compliance-${kinds[i]}`, "POST", "/compliance/invoices", { Authorization: basic(cToken, cSecret) }, {
      invoiceHash: d.invoiceHash,
      uuid: d.snapshot.uuid,
      invoice: Buffer.from(d.xml, "utf8").toString("base64"),
    });
    log(`compliance check ${kinds[i]}: ${summary(r)}`);
  }

  const pcsid = await call("3-production-csid", "POST", "/production/csids", { Authorization: basic(cToken, cSecret) }, { compliance_request_id: String(requestId) });
  log(`production CSID: ${summary(pcsid)}`);
  const pToken = pcsid.body?.binarySecurityToken as string | undefined;
  const pSecret = pcsid.body?.secret as string | undefined;
  if (!pToken || !pSecret) throw new Error("No production CSID; stopping");
  const pCert = certificateFromBinarySecurityToken(pToken);
  log(`  certificate issuer "${pCert.issuerName}", valid to ${pCert.validTo.toISOString()}`);
  writeFileSync(join(outDir, "production-certificate.pem"), pCert.pem);

  // The developer portal answers the production-CSID call with one fixed test certificate (not issued for our key), so
  // documents are signed with the compliance certificate, which is ours; authentication still uses the production CSID.
  const ownKey = pCert.publicKeyDer.equals(kp.publicKeyDer);
  log(`  production certificate is for our key: ${ownKey ? "yes" : "no (fixed sandbox certificate); signing with the compliance certificate"}`);
  const signingCert = ownKey ? pCert.pem : cCert.pem;
  const later = new Date();
  const live = kinds.map((k, i) => sampleSnapshot(k, SELLER, later, 100 + i));
  const liveChain = signChain(live, { privateKeyPem: kp.privateKeyPem, certificate: signingCert }, chain.head, later);
  for (const [i, d] of liveChain.documents.entries()) {
    const standard = d.snapshot.path === "standard";
    writeFileSync(join(outDir, `4-${standard ? "clearance" : "reporting"}-${kinds[i]}.xml`), d.xml);
    const r = await call(
      `4-${standard ? "clearance" : "reporting"}-${kinds[i]}`,
      "POST",
      standard ? "/invoices/clearance/single" : "/invoices/reporting/single",
      { Authorization: basic(pToken, pSecret), "Clearance-Status": standard ? "1" : "0" },
      { invoiceHash: d.invoiceHash, uuid: d.snapshot.uuid, invoice: Buffer.from(d.xml, "utf8").toString("base64") },
    );
    log(`${standard ? "clearance" : "reporting"} ${kinds[i]}: ${summary(r)}`);
    const cleared = r.body?.clearedInvoice;
    if (typeof cleared === "string") writeFileSync(join(outDir, `4-cleared-${kinds[i]}.xml`), Buffer.from(cleared, "base64"));
  }

  // Phase 5, on the compliance endpoint: the cases the six samples do not cover, and two deliberately broken documents
  // that must fail (proof that a PASS means the sandbox really checked the hash and the signature).
  const base = (kind: SampleKind, n: number) => sampleSnapshot(kind, SELLER, later, 200 + n);
  const extras: { name: string; snapshot: ReturnType<typeof base>; tamper?: "hash" | "signature" }[] = [
    {
      name: "discount-zero-exempt",
      snapshot: {
        ...base("standard", 1),
        discount: { discount_type: "pct", discount_pct: 10 },
        lines: [
          { description: "Laptop", uom: "PCE", qty: 2, rate: 1234.5, amount: 2469, vat_category: "S", vat_rate: 15 },
          { description: "Export freight", uom: "PCE", qty: 1, rate: 300, amount: 300, vat_category: "Z", vat_rate: 0, vat_exemption_code: "VATEX-SA-32" },
          { description: "Bank charge", uom: "PCE", qty: 1, rate: 25, amount: 25, vat_category: "E", vat_rate: 0, vat_exemption_code: "VATEX-SA-29" },
        ],
      },
    },
    {
      name: "line-vs-group-rounding",
      snapshot: {
        ...base("simplified", 2),
        lines: [1, 2, 3].map((i) => ({ description: `Item ${i}`, uom: "PCE", qty: 1, rate: 1.03, amount: 1.03, vat_category: "S" as const, vat_rate: 15 })),
      },
    },
    { name: "broken-hash", snapshot: base("simplified", 3), tamper: "hash" },
    { name: "broken-signature-standard", snapshot: base("standard", 4), tamper: "signature" },
    { name: "broken-signature-simplified", snapshot: base("simplified", 5), tamper: "signature" },
  ];
  const extraChain = signChain(extras.map((e) => e.snapshot), { privateKeyPem: kp.privateKeyPem, certificate: cCert.pem }, { lastIcv: 0, lastHash: null }, later);
  for (const [i, d] of extraChain.documents.entries()) {
    const e = extras[i];
    let xml = d.xml;
    let hash = d.invoiceHash;
    if (e.tamper === "hash") hash = Buffer.alloc(32, 7).toString("base64");
    if (e.tamper === "signature") {
      const other = signChain([base(e.snapshot.path === "standard" ? "standard" : "simplified", 9)], { privateKeyPem: kp.privateKeyPem, certificate: cCert.pem }, { lastIcv: 0, lastHash: null }, later).documents[0];
      xml = xml.replace(d.signatureValue, other.signatureValue);
    }
    writeFileSync(join(outDir, `5-extra-${e.name}.xml`), xml);
    const r = await call(`5-extra-${e.name}`, "POST", "/compliance/invoices", { Authorization: basic(cToken, cSecret) }, {
      invoiceHash: hash,
      uuid: d.snapshot.uuid,
      invoice: Buffer.from(xml, "utf8").toString("base64"),
    });
    log(`extra ${e.name}: ${summary(r)}`);
  }

  writeFileSync(join(outDir, "report.md"), report.join("\n") + "\n");
  process.stdout.write(`\nRaw responses: ${outDir}\n`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
