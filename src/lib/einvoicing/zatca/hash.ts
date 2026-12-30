import { createHash } from "node:crypto";
import { canonicalize, parseXml, textOf, type XElement } from "./c14n";
import { ZATCA_UNVERIFIED } from "./unverified";

// The invoice hash [DTG 5.2 step 1, XML BR-KSA-26]: the document without ext:UBLExtensions, cac:Signature and the QR
// cac:AdditionalDocumentReference (the three XPath transforms of the signature), canonicalised with C14N 1.1, SHA-256,
// base64. It is the API's `invoiceHash`, the first reference's DigestValue, and the next document's previous hash.

export const NS = {
  invoice: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  cac: "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
  cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
  ext: "urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2",
  sig: "urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2",
  sac: "urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2",
  sbc: "urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2",
  ds: "http://www.w3.org/2000/09/xmldsig#",
  xades: "http://uri.etsi.org/01903/v1.3.2#",
} as const;

/** Previous hash of the first document of a chain (ZATCA_UNVERIFIED.firstPreviousHash). */
export const FIRST_PREVIOUS_HASH = ZATCA_UNVERIFIED.firstPreviousHash;

const is = (el: XElement, ns: string, local: string) => el.ns === ns && el.local === local;

/** The elements the three XPath transforms of the invoice reference exclude, wherever they sit. */
export function excludedFromHash(el: XElement): boolean {
  if (is(el, NS.ext, "UBLExtensions") || is(el, NS.cac, "Signature")) return true;
  if (!is(el, NS.cac, "AdditionalDocumentReference")) return false;
  return el.children.some((c) => c.kind === "element" && is(c, NS.cbc, "ID") && textOf(c) === "QR");
}

/** The exact bytes that are hashed (UTF-8 of this string). */
export function hashedPart(xml: string): string {
  return canonicalize(parseXml(xml), excludedFromHash);
}

export function sha256(data: string | Buffer): Buffer {
  return createHash("sha256").update(data).digest();
}

/** base64 of the SHA-256 of the hashed part (44 characters). */
export function invoiceHash(xml: string): string {
  return sha256(Buffer.from(hashedPart(xml), "utf8")).toString("base64");
}
