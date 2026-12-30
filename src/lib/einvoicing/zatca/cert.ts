import { X509Certificate } from "node:crypto";
import { bitStringBytes, children, derToPem, pemToDer, readTlv, TAG } from "./der";
import { ZATCA_UNVERIFIED } from "./unverified";

// What the signature and the QR need from a unit's CSID certificate. A certificate is public data: none of this is secret.

export type CsidCertificate = {
  /** The base64 body exactly as it goes into ds:X509Certificate (no header, no line breaks). */
  base64: string;
  der: Buffer;
  pem: string;
  /** X509IssuerName text for the signed properties. */
  issuerName: string;
  /** Serial number in decimal, for X509SerialNumber. */
  serialDecimal: string;
  /** SubjectPublicKeyInfo DER: QR tag 8. */
  publicKeyDer: Buffer;
  /** The issuing CA's signature over the certificate (DER ECDSA-Sig-Value): QR tag 9. */
  caSignature: Buffer;
  validFrom: Date;
  validTo: Date;
};

/** Accepts a PEM, a bare base64 body, or DER bytes. */
export function parseCsidCertificate(input: string | Buffer): CsidCertificate {
  const der = Buffer.isBuffer(input) ? input : input.includes("-----BEGIN") ? pemToDer(input) : Buffer.from(input.replace(/\s+/g, ""), "base64");
  const x = new X509Certificate(der);
  return {
    base64: der.toString("base64"),
    der,
    pem: derToPem(der, "CERTIFICATE"),
    issuerName: issuerNameText(x),
    serialDecimal: BigInt(`0x${x.serialNumber}`).toString(10),
    publicKeyDer: x.publicKey.export({ type: "spki", format: "der" }),
    caSignature: certificateSignature(der),
    validFrom: new Date(x.validFrom),
    validTo: new Date(x.validTo),
  };
}

/**
 * UNVERIFIED until S0: RFC 4514 order (Node lists the attributes in DER order, one per line) joined with
 * ZATCA_UNVERIFIED.issuerNameSeparator.
 */
export function issuerNameText(x: X509Certificate): string {
  return x.issuer.split("\n").filter(Boolean).reverse().join(ZATCA_UNVERIFIED.issuerNameSeparator);
}

/** Certificate ::= SEQUENCE { tbsCertificate, signatureAlgorithm, signatureValue BIT STRING } -> the signature bytes. */
export function certificateSignature(der: Buffer): Buffer {
  const cert = readTlv(der);
  if (cert.tag !== TAG.SEQUENCE) throw new Error("Not a certificate");
  const parts = children(cert.value);
  if (parts.length !== 3) throw new Error("Not a certificate");
  return Buffer.from(bitStringBytes(parts[2]));
}

/**
 * UNVERIFIED until S0 (14 #4): ZATCA's `binarySecurityToken` is base64 of the certificate's base64 body. The token is
 * also the Basic-auth user name, so it is kept as received; this only turns it into a certificate.
 */
export function certificateFromBinarySecurityToken(token: string): CsidCertificate {
  return parseCsidCertificate(Buffer.from(token, "base64").toString("ascii"));
}
