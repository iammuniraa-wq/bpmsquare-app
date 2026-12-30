import { createPublicKey, sign as ecdsaSign, verify as ecdsaVerify } from "node:crypto";
import { parseCsidCertificate, type CsidCertificate } from "./cert";
import { loadPrivateKey } from "./csr";
import { invoiceHash, NS, sha256 } from "./hash";
import { buildZatcaQr } from "./qr";
import { ZATCA_UNVERIFIED } from "./unverified";
import { buildInvoiceXml, invoiceFacts, ZatcaBuildError, type ZatcaSnapshot } from "./xml";

// XAdES B-B enveloped signature in ZATCA's form [SEC 2.3.3, DTG 5.2 steps 2-6] and the QR that carries it.
// The ext:UBLExtensions block is written in the exact layout of ZATCA's signed samples: the signed-properties digest is
// taken over that block's own bytes, so its whitespace is part of the contract (the invoice hash is not affected: the
// block is excluded from it).

const ALG = {
  c14n11: "http://www.w3.org/2006/12/xml-c14n11",
  ecdsaSha256: "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256",
  xpath: "http://www.w3.org/TR/1999/REC-xpath-19991116",
  sha256: "http://www.w3.org/2001/04/xmlenc#sha256",
};

const ind = (n: number) => " ".repeat(n);

const hexTextBase64 = (data: string | Buffer) => Buffer.from(sha256(data).toString("hex"), "utf8").toString("base64");
const rawBase64 = (data: string | Buffer) => sha256(data).toString("base64");

/** xades:CertDigest. Settled by ZATCA's signed samples: base64 of the hex SHA-256 of the certificate's base64 text. */
export function certificateDigest(cert: CsidCertificate): string {
  const input = ZATCA_UNVERIFIED.certDigestInput === "der" ? cert.der : Buffer.from(cert.base64, "utf8");
  return ZATCA_UNVERIFIED.certDigestEncoding === "raw" ? rawBase64(input) : hexTextBase64(input);
}

/** Settled form: the SDK writes local time without a suffix; the instant is the server clock in Saudi time. */
export function signingTimeText(d: Date): string {
  if (ZATCA_UNVERIFIED.signingTimeZone === "utc-z") return d.toISOString().replace(/\.\d{3}Z$/, "Z");
  return new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 19);
}

type SignedProps = { signingTime: string; certDigest: string; issuerName: string; serial: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * xades:SignedProperties at its place in the block (32 spaces in). With `forDigest` the namespace declarations are
 * written the way exclusive C14N writes the subtree: xmlns:xades on the element, xmlns:ds on every ds element.
 * Confirmed against ZATCA's signed simplified sample (its digest reproduces exactly).
 */
export function signedPropertiesXml(p: SignedProps, forDigest: boolean): string {
  const xades = forDigest ? ` xmlns:xades="${NS.xades}"` : "";
  const ds = forDigest ? ` xmlns:ds="${NS.ds}"` : "";
  return [
    `<xades:SignedProperties${xades} Id="xadesSignedProperties">`,
    `${ind(36)}<xades:SignedSignatureProperties>`,
    `${ind(40)}<xades:SigningTime>${esc(p.signingTime)}</xades:SigningTime>`,
    `${ind(40)}<xades:SigningCertificate>`,
    `${ind(44)}<xades:Cert>`,
    `${ind(48)}<xades:CertDigest>`,
    `${ind(52)}<ds:DigestMethod${ds} Algorithm="${ALG.sha256}"/>`,
    `${ind(52)}<ds:DigestValue${ds}>${esc(p.certDigest)}</ds:DigestValue>`,
    `${ind(48)}</xades:CertDigest>`,
    `${ind(48)}<xades:IssuerSerial>`,
    `${ind(52)}<ds:X509IssuerName${ds}>${esc(p.issuerName)}</ds:X509IssuerName>`,
    `${ind(52)}<ds:X509SerialNumber${ds}>${esc(p.serial)}</ds:X509SerialNumber>`,
    `${ind(48)}</xades:IssuerSerial>`,
    `${ind(44)}</xades:Cert>`,
    `${ind(40)}</xades:SigningCertificate>`,
    `${ind(36)}</xades:SignedSignatureProperties>`,
    `${ind(32)}</xades:SignedProperties>`,
  ].join("\n");
}

/** Digest of the second reference. Settled: hex-text base64 over the exclusive-C14N form above. */
export function signedPropertiesDigest(p: SignedProps): string {
  const bytes = Buffer.from(signedPropertiesXml(p, true), "utf8");
  return ZATCA_UNVERIFIED.signedPropertiesDigestEncoding === "raw" ? rawBase64(bytes) : hexTextBase64(bytes);
}

/** The whole ext:UBLExtensions block, in the layout of ZATCA's samples. */
export function ublExtensionsXml(v: { invoiceHash: string; signedPropertiesDigest: string; signatureValue: string; certificateBase64: string; props: SignedProps }): string {
  const xpath = (expr: string) =>
    [`${ind(36)}<ds:Transform Algorithm="${ALG.xpath}">`, `${ind(40)}<ds:XPath>${esc(expr)}</ds:XPath>`, `${ind(36)}</ds:Transform>`].join("\n");
  return [
    `<ext:UBLExtensions>`,
    `${ind(4)}<ext:UBLExtension>`,
    `${ind(8)}<ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>`,
    `${ind(8)}<ext:ExtensionContent>`,
    `${ind(12)}<sig:UBLDocumentSignatures xmlns:sig="${NS.sig}" xmlns:sac="${NS.sac}" xmlns:sbc="${NS.sbc}">`,
    `${ind(16)}<sac:SignatureInformation>`,
    `${ind(20)}<cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>`,
    `${ind(20)}<sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>`,
    `${ind(20)}<ds:Signature xmlns:ds="${NS.ds}" Id="signature">`,
    `${ind(24)}<ds:SignedInfo>`,
    `${ind(28)}<ds:CanonicalizationMethod Algorithm="${ALG.c14n11}"/>`,
    `${ind(28)}<ds:SignatureMethod Algorithm="${ALG.ecdsaSha256}"/>`,
    `${ind(28)}<ds:Reference Id="invoiceSignedData" URI="">`,
    `${ind(32)}<ds:Transforms>`,
    xpath("not(//ancestor-or-self::ext:UBLExtensions)"),
    xpath("not(//ancestor-or-self::cac:Signature)"),
    xpath("not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])"),
    `${ind(36)}<ds:Transform Algorithm="${ALG.c14n11}"/>`,
    `${ind(32)}</ds:Transforms>`,
    `${ind(32)}<ds:DigestMethod Algorithm="${ALG.sha256}"/>`,
    `${ind(32)}<ds:DigestValue>${v.invoiceHash}</ds:DigestValue>`,
    `${ind(28)}</ds:Reference>`,
    `${ind(28)}<ds:Reference Type="${ZATCA_UNVERIFIED.signedPropertiesReferenceType}" URI="#xadesSignedProperties">`,
    `${ind(32)}<ds:DigestMethod Algorithm="${ALG.sha256}"/>`,
    `${ind(32)}<ds:DigestValue>${v.signedPropertiesDigest}</ds:DigestValue>`,
    `${ind(28)}</ds:Reference>`,
    `${ind(24)}</ds:SignedInfo>`,
    `${ind(24)}<ds:SignatureValue>${v.signatureValue}</ds:SignatureValue>`,
    `${ind(24)}<ds:KeyInfo>`,
    `${ind(28)}<ds:X509Data>`,
    `${ind(32)}<ds:X509Certificate>${v.certificateBase64}</ds:X509Certificate>`,
    `${ind(28)}</ds:X509Data>`,
    `${ind(24)}</ds:KeyInfo>`,
    `${ind(24)}<ds:Object>`,
    `${ind(28)}<xades:QualifyingProperties xmlns:xades="${NS.xades}" Target="signature">`,
    `${ind(32)}${signedPropertiesXml(v.props, false)}`,
    `${ind(28)}</xades:QualifyingProperties>`,
    `${ind(24)}</ds:Object>`,
    `${ind(20)}</ds:Signature>`,
    `${ind(16)}</sac:SignatureInformation>`,
    `${ind(12)}</sig:UBLDocumentSignatures>`,
    `${ind(8)}</ext:ExtensionContent>`,
    `${ind(4)}</ext:UBLExtension>`,
    `</ext:UBLExtensions>`,
  ].join("\n");
}

/** ds:SignatureValue: ECDSA (secp256k1, SHA-256, DER) over the 32 bytes of the invoice hash [DTG 5.2 step 2]. */
export function signHash(invoiceHashB64: string, privateKeyPem: string): string {
  return ecdsaSign("sha256", Buffer.from(invoiceHashB64, "base64"), { key: loadPrivateKey(privateKeyPem), dsaEncoding: "der" }).toString("base64");
}

export function verifyHashSignature(invoiceHashB64: string, signatureB64: string, publicKeyDer: Buffer): boolean {
  const key = createPublicKey({ key: publicKeyDer, format: "der", type: "spki" });
  return ecdsaVerify("sha256", Buffer.from(invoiceHashB64, "base64"), { key, dsaEncoding: "der" }, Buffer.from(signatureB64, "base64"));
}

export type SignedDocument = {
  /** The signed XML as sent to ZATCA (UTF-8). */
  xml: string;
  invoiceHash: string;
  signatureValue: string;
  qr: string;
  certificateDigest: string;
  signedPropertiesDigest: string;
  signingTime: string;
};

export function signInvoice(opts: { snapshot: ZatcaSnapshot; privateKeyPem: string; certificate: string | Buffer | CsidCertificate; signingTime: Date }): SignedDocument {
  const c = opts.certificate;
  const cert = typeof c === "string" || Buffer.isBuffer(c) ? parseCsidCertificate(c) : c;
  const key = loadPrivateKey(opts.privateKeyPem);
  const ownSpki = createPublicKey(key).export({ type: "spki", format: "der" });
  if (!ownSpki.equals(cert.publicKeyDer)) throw new ZatcaBuildError("The certificate was not issued for this unit's key");

  const facts = invoiceFacts(opts.snapshot);
  const unsigned = buildInvoiceXml(opts.snapshot);
  const hash = invoiceHash(unsigned);
  const signatureValue = signHash(hash, opts.privateKeyPem);
  const props: SignedProps = {
    signingTime: signingTimeText(opts.signingTime),
    certDigest: certificateDigest(cert),
    issuerName: cert.issuerName,
    serial: cert.serialDecimal,
  };
  const spDigest = signedPropertiesDigest(props);
  const qr = buildZatcaQr({
    sellerName: facts.sellerName,
    sellerVat: facts.sellerVat,
    issueDate: facts.issueDate,
    issueTime: facts.issueTime,
    totalWithVat: facts.totalWithVat,
    vatTotal: facts.vatTotal,
    invoiceHash: hash,
    signatureValue,
    publicKeyDer: cert.publicKeyDer,
    caSignature: opts.snapshot.path === "simplified" ? cert.caSignature : null,
  });
  const ext = ublExtensionsXml({ invoiceHash: hash, signedPropertiesDigest: spDigest, signatureValue, certificateBase64: cert.base64, props });
  const xml = buildInvoiceXml(opts.snapshot, { qr, ublExtensions: ext });
  if (invoiceHash(xml) !== hash) throw new ZatcaBuildError("Signing changed the hashed part of the document");
  return { xml, invoiceHash: hash, signatureValue, qr, certificateDigest: props.certDigest, signedPropertiesDigest: spDigest, signingTime: props.signingTime };
}
