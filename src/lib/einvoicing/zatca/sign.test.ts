import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { certificateFromBinarySecurityToken, parseCsidCertificate } from "./cert";
import { findFirst, parseXml, textOf } from "./c14n";
import { generateUnitKeyPair } from "./csr";
import { FIRST_PREVIOUS_HASH, invoiceHash, NS } from "./hash";
import { buildZatcaQr, decodeTlv, encodeTlv, QrError, qrTimestamp, readZatcaQr } from "./qr";
import { SAMPLE_KINDS, sampleSnapshot, signChain } from "./samples";
import {
  certificateDigest, signedPropertiesDigest, signedPropertiesXml, signHash, signingTimeText, signInvoice, ublExtensionsXml, verifyHashSignature,
} from "./sign";
import { issueTestCertificate, makeTestCa, TEST_SELLER } from "./testSupport";
import { ZATCA_UNVERIFIED } from "./unverified";
import { ZatcaBuildError } from "./xml";

const fixture = (name: string) => readFileSync(join(__dirname, "__fixtures__", name), "utf8");
const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))![1];

describe("ZATCA's signed simplified sample, recomputed", () => {
  const xml = fixture("oas-simplified-invoice.xml");
  const cert = parseCsidCertificate(tag(xml, "ds:X509Certificate"));
  const props = {
    signingTime: tag(xml, "xades:SigningTime"),
    certDigest: xml.match(/<xades:CertDigest>[\s\S]*?<ds:DigestValue>([^<]*)</)![1],
    issuerName: tag(xml, "ds:X509IssuerName"),
    serial: tag(xml, "ds:X509SerialNumber"),
  };
  const digests = [...xml.matchAll(/<ds:DigestValue>([^<]*)<\/ds:DigestValue>/g)].map((m) => m[1]);

  it("its signature verifies over the invoice hash with the certificate's key", () => {
    expect(verifyHashSignature(invoiceHash(xml), tag(xml, "ds:SignatureValue"), cert.publicKeyDer)).toBe(true);
  });

  it("certificate digest = base64 of the hex SHA-256 of the certificate's base64 text (was UNVERIFIED, settled by the sample)", () => {
    expect(ZATCA_UNVERIFIED.certDigestInput).toBe("base64-text");
    expect(ZATCA_UNVERIFIED.certDigestEncoding).toBe("hex-text");
    expect(certificateDigest(cert)).toBe(props.certDigest);
  });

  it("issuer name and serial come out of the certificate as the sample writes them", () => {
    expect(cert.issuerName).toBe(props.issuerName);
    expect(cert.serialDecimal).toBe(props.serial);
  });

  it("signed-properties digest reproduces from the embedded block (exclusive-C14N namespaces, hex text)", () => {
    expect(ZATCA_UNVERIFIED.signedPropertiesDigestEncoding).toBe("hex-text");
    expect(signedPropertiesDigest(props)).toBe(digests[1]);
  });

  it("our signed-properties and extension blocks have the sample's exact layout", () => {
    expect(xml).toContain(signedPropertiesXml(props, false));
    const block = xml.slice(xml.indexOf("<ext:UBLExtensions>"), xml.indexOf("</ext:UBLExtensions>") + "</ext:UBLExtensions>".length);
    const ours = ublExtensionsXml({
      invoiceHash: digests[0], signedPropertiesDigest: digests[1], signatureValue: tag(xml, "ds:SignatureValue"), certificateBase64: cert.base64, props,
    });
    expect(ours).toBe(block.replace(/<sac:SignatureInformation> \n/, "<sac:SignatureInformation>\n"));
    expect(ZATCA_UNVERIFIED.signedPropertiesReferenceType).toBe("http://www.w3.org/2000/09/xmldsig#SignatureProperties");
  });

  it("its QR: tag 3 = XML date T time, tags 6/7 = base64 text, 8 = public key, 9 = CA signature (settled by the sample)", () => {
    const qr = readZatcaQr(xml.match(/<cbc:ID>QR<\/cbc:ID>[\s\S]*?mimeCode="text\/plain">([^<]*)</)![1]);
    expect(qr[2]).toBe("399999999900003");
    expect(qr[3]).toBe(`${tag(xml, "cbc:IssueDate")}T${tag(xml, "cbc:IssueTime")}`);
    expect(qr[4]).toBe("231.15");
    expect(qr[6]).toBe(invoiceHash(xml));
    expect(qr[7]).toBe(tag(xml, "ds:SignatureValue"));
    expect(qr[8]).toBe(cert.publicKeyDer.toString("base64"));
    expect(qr[9]).toBe(cert.caSignature.toString("base64"));
    expect(ZATCA_UNVERIFIED.qrTimestamp).toBe("xml-date-T-time");
    expect(ZATCA_UNVERIFIED.qrHashAndSignature).toBe("base64-text");
  });

  it("the standard sample's QR has no tag 9 (ZATCA stamps standard documents itself)", () => {
    const std = fixture("oas-standard-invoice.xml");
    const qr = readZatcaQr(std.match(/<cbc:ID>QR<\/cbc:ID>[\s\S]*?mimeCode="text\/plain">([^<]*)</)![1]);
    expect(Object.keys(qr).map(Number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("signing time is written in Saudi time without a suffix, like the sample (accepted by the sandbox)", () => {
    expect(ZATCA_UNVERIFIED.signingTimeZone).toBe("riyadh-no-suffix");
    expect(signingTimeText(new Date("2026-12-30T21:30:05.123Z"))).toBe("2026-12-31T00:30:05");
    expect(props.signingTime).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
  });
});

describe("TLV", () => {
  it("encodes and decodes, and refuses values over 255 bytes", () => {
    const recs = [{ tag: 1, value: Buffer.from("abc") }, { tag: 9, value: Buffer.alloc(255, 7) }];
    expect(decodeTlv(encodeTlv(recs))).toEqual(recs);
    expect(() => encodeTlv([{ tag: 1, value: Buffer.alloc(256) }])).toThrow(QrError);
    expect(() => decodeTlv(Buffer.from([1, 5, 65]))).toThrow(QrError);
  });

  it("reproduces ZATCA's published QR example (Bobs Records, tags 1 to 5)", () => {
    const b64 = encodeTlv([
      { tag: 1, value: Buffer.from("Bobs Records") },
      { tag: 2, value: Buffer.from("310122393500003") },
      { tag: 3, value: Buffer.from("2022-04-25T15:30:00Z") },
      { tag: 4, value: Buffer.from("1000.00") },
      { tag: 5, value: Buffer.from("150.00") },
    ]).toString("base64");
    expect(b64).toBe("AQxCb2JzIFJlY29yZHMCDzMxMDEyMjM5MzUwMDAwMwMUMjAyMi0wNC0yNVQxNTozMDowMFoEBzEwMDAuMDAFBjE1MC4wMA==");
  });

  it("qrTimestamp joins the XML date and time", () => {
    expect(qrTimestamp("2026-12-31", "01:15:09")).toBe("2026-12-31T01:15:09");
  });
});

describe("sign with our own key and a test certificate (round trip)", () => {
  const unit = generateUnitKeyPair();
  const ca = makeTestCa();
  const certPem = issueTestCertificate({ subjectPublicKeyDer: unit.publicKeyDer, ca }).pem;
  const when = new Date("2026-12-30T08:00:00Z");

  it("signs every document type; hash, signature, digests and QR all check out", () => {
    for (const kind of SAMPLE_KINDS) {
      const snapshot = sampleSnapshot(kind, TEST_SELLER, when, 7);
      const d = signInvoice({ snapshot, privateKeyPem: unit.privateKeyPem, certificate: certPem, signingTime: when });
      const root = parseXml(d.xml);
      expect(invoiceHash(d.xml)).toBe(d.invoiceHash);
      expect(verifyHashSignature(d.invoiceHash, d.signatureValue, unit.publicKeyDer)).toBe(true);
      expect(tag(d.xml, "ds:SignatureValue")).toBe(d.signatureValue);
      const props = {
        signingTime: tag(d.xml, "xades:SigningTime"),
        certDigest: d.certificateDigest,
        issuerName: tag(d.xml, "ds:X509IssuerName"),
        serial: tag(d.xml, "ds:X509SerialNumber"),
      };
      expect(props.issuerName).toBe("CN=TSZEINVOICE-SubCA-1, DC=extgazt, DC=gov, DC=local");
      expect(props.serial).toBe("2475382886904809774818644480820936050208702411");
      expect(d.xml).toContain(signedPropertiesXml(props, false));
      expect(signedPropertiesDigest(props)).toBe(d.signedPropertiesDigest);
      const qr = readZatcaQr(d.qr);
      expect(qr[1]).toBe(TEST_SELLER.name_ar);
      expect(qr[3]).toBe("2026-12-30T11:00:00");
      expect(qr[4]).toBe("231.15");
      expect(qr[5]).toBe("30.15");
      expect(qr[6]).toBe(d.invoiceHash);
      expect(qr[7]).toBe(d.signatureValue);
      expect(Buffer.from(qr[8], "base64").equals(unit.publicKeyDer)).toBe(true);
      expect(9 in qr).toBe(kind.startsWith("simplified"));
      expect(d.qr.length).toBeLessThanOrEqual(700);
      const qrRef = findFirst(root, (e) => e.ns === NS.cac && e.local === "AdditionalDocumentReference" && textOf(e).startsWith("QR"));
      expect(qrRef && textOf(qrRef).slice(2)).toBe(d.qr);
    }
  });

  it("a forged hash does not verify", () => {
    const sig = signHash(Buffer.alloc(32, 2).toString("base64"), unit.privateKeyPem);
    expect(verifyHashSignature(Buffer.alloc(32, 2).toString("base64"), sig, unit.publicKeyDer)).toBe(true);
    expect(verifyHashSignature(Buffer.alloc(32, 1).toString("base64"), sig, unit.publicKeyDer)).toBe(false);
  });

  it("refuses a certificate issued for another key", () => {
    const other = generateUnitKeyPair();
    const snapshot = sampleSnapshot("standard", TEST_SELLER, when, 1);
    expect(() => signInvoice({ snapshot, privateKeyPem: other.privateKeyPem, certificate: certPem, signingTime: when })).toThrow(ZatcaBuildError);
  });

  it("chains documents: counter +1 and each previous hash is the hash before it", () => {
    const snaps = SAMPLE_KINDS.map((k, i) => sampleSnapshot(k, TEST_SELLER, when, i + 1));
    const { documents, head } = signChain(snaps, { privateKeyPem: unit.privateKeyPem, certificate: certPem }, { lastIcv: 0, lastHash: null }, when);
    expect(documents.map((d) => d.snapshot.icv)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(documents[0].snapshot.previousHash).toBe(FIRST_PREVIOUS_HASH);
    for (let i = 1; i < documents.length; i++) expect(documents[i].snapshot.previousHash).toBe(documents[i - 1].invoiceHash);
    expect(head).toEqual({ lastIcv: 6, lastHash: documents[5].invoiceHash });
  });

  it("binarySecurityToken is base64 of the certificate's base64 body (settled by the OAS compliance response example)", () => {
    const sample = JSON.parse(fixture("oas-samples.json")).complianceCsidToken as string;
    const fromToken = certificateFromBinarySecurityToken(sample);
    expect(fromToken.issuerName).toBe("CN=eInvoicing");
    expect(fromToken.publicKeyDer.length).toBe(88);
    const body = certPem.replace(/-----[A-Z ]+-----|\s/g, "");
    const token = Buffer.from(body, "ascii").toString("base64");
    expect(certificateFromBinarySecurityToken(token).base64).toBe(body);
  });

  it("QR builder refuses a payload over 700 characters", () => {
    expect(() => buildZatcaQr({
      sellerName: "x".repeat(250), sellerVat: "x".repeat(250), issueDate: "2026-01-01", issueTime: "00:00:00", totalWithVat: "1.00", vatTotal: "0.15",
      invoiceHash: "h", signatureValue: "s", publicKeyDer: Buffer.alloc(88),
    })).toThrow(QrError);
  });
});
