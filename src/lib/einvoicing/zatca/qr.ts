import { ZATCA_UNVERIFIED } from "./unverified";
import { qrSvg } from "@/lib/qr";

// The QR payload [SEC 4, DTG 6]: TLV records (one-byte tag, one-byte length, value), base64 of the whole byte array.
// Only the TEXT is made here. Drawing the QR image is slice S6 (QrSvgRenderer below is the seam it fills); the print page
// and the PDF take the text from the document row.

export const QR_MAX_LENGTH = 700;

export class QrError extends Error {}

export type TlvRecord = { tag: number; value: Buffer };

export function encodeTlv(records: TlvRecord[]): Buffer {
  const parts: Buffer[] = [];
  for (const r of records) {
    if (!Number.isInteger(r.tag) || r.tag < 1 || r.tag > 255) throw new QrError(`Bad QR tag ${r.tag}`);
    if (r.value.length > 255) throw new QrError(`QR tag ${r.tag} is longer than 255 bytes`);
    parts.push(Buffer.from([r.tag, r.value.length]), r.value);
  }
  return Buffer.concat(parts);
}

export function decodeTlv(bytes: Buffer): TlvRecord[] {
  const out: TlvRecord[] = [];
  let p = 0;
  while (p < bytes.length) {
    if (p + 2 > bytes.length) throw new QrError("Truncated QR payload");
    const tag = bytes[p];
    const len = bytes[p + 1];
    if (p + 2 + len > bytes.length) throw new QrError("Truncated QR payload");
    out.push({ tag, value: bytes.subarray(p + 2, p + 2 + len) });
    p += 2 + len;
  }
  return out;
}

export type QrInput = {
  sellerName: string;
  sellerVat: string;
  issueDate: string;
  issueTime: string;
  totalWithVat: string;
  vatTotal: string;
  /** base64 invoice hash. */
  invoiceHash: string;
  /** base64 ECDSA signature (ds:SignatureValue). */
  signatureValue: string;
  /** SubjectPublicKeyInfo DER of the certificate's key. */
  publicKeyDer: Buffer;
  /** The CA's signature over the CSID certificate; given for simplified documents only. */
  caSignature?: Buffer | null;
};

/** Settled by ZATCA's signed OAS samples: tag 3 is the issue date and time exactly as in the XML, joined with "T". */
export function qrTimestamp(issueDate: string, issueTime: string): string {
  if (ZATCA_UNVERIFIED.qrTimestamp === "utc-z") {
    return new Date(`${issueDate}T${issueTime.replace(/Z$/, "")}+03:00`).toISOString().replace(/\.\d{3}Z$/, "Z");
  }
  return `${issueDate}T${issueTime}`;
}

const textOrBytes = (b64: string) => (ZATCA_UNVERIFIED.qrHashAndSignature === "raw-bytes" ? Buffer.from(b64, "base64") : Buffer.from(b64, "utf8"));

export function buildZatcaQr(q: QrInput): string {
  const records: TlvRecord[] = [
    { tag: 1, value: Buffer.from(q.sellerName, "utf8") },
    { tag: 2, value: Buffer.from(q.sellerVat, "utf8") },
    { tag: 3, value: Buffer.from(qrTimestamp(q.issueDate, q.issueTime), "utf8") },
    { tag: 4, value: Buffer.from(q.totalWithVat, "utf8") },
    { tag: 5, value: Buffer.from(q.vatTotal, "utf8") },
    { tag: 6, value: textOrBytes(q.invoiceHash) },
    { tag: 7, value: textOrBytes(q.signatureValue) },
    { tag: 8, value: q.publicKeyDer },
  ];
  if (q.caSignature) records.push({ tag: 9, value: q.caSignature });
  const text = encodeTlv(records).toString("base64");
  if (text.length > QR_MAX_LENGTH) throw new QrError(`QR text is ${text.length} characters, the limit is ${QR_MAX_LENGTH}`);
  return text;
}

/** The QR text back as readable fields (tags 1 to 7 as text, 8 and 9 as base64 of their bytes). */
export function readZatcaQr(text: string): Record<number, string> {
  const out: Record<number, string> = {};
  for (const r of decodeTlv(Buffer.from(text, "base64"))) out[r.tag] = r.tag >= 8 ? r.value.toString("base64") : r.value.toString("utf8");
  return out;
}

/** Turns the QR text into an SVG for the print page and the PDF (src/lib/qr: byte mode, ECC M, no package). */
export type QrSvgRenderer = (text: string) => string;

export const renderZatcaQrSvg: QrSvgRenderer = (text) => qrSvg(text, { ecc: "M", margin: 4, size: 140, label: "ZATCA e-invoice QR code" });
