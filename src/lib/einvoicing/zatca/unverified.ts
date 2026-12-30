// Every ZATCA detail the official PDFs do not settle on their own, in one file (design section 14). A correction is a
// change of one value here (base URLs and CSR template names live with the environments in env.ts). Each value has a
// test that pins it; UNVERIFIED_POINTS says, per value, whether it is settled and by what.
//
// "OAS sample" below = ZATCA's Integration Sandbox OpenAPI files (docs/design/zatca-oas/, untracked) and the signed
// invoices and CSR decoded from them into __fixtures__/. Our code reproduces those samples byte for byte in the tests.

export const ZATCA_UNVERIFIED = {
  /** Settled (OAS sample CSR): the certificate template name is a UTF8String. */
  csrTemplateNameType: "utf8" as "printable" | "utf8",

  /** Settled (OAS compliance request example): `csr` is base64 of the PEM text, headers and line breaks included. */
  csrApiEncoding: "base64-of-pem" as "base64-of-pem" | "base64-of-der",

  /** Settled (OAS signed samples): SHA-256 over the certificate's base64 text, written as base64 of the hex digest. */
  certDigestInput: "base64-text" as "base64-text" | "der",
  certDigestEncoding: "hex-text" as "hex-text" | "raw",

  /**
   * Settled (OAS signed sample): SHA-256 over xades:SignedProperties exactly as embedded, written the way exclusive C14N
   * writes the subtree (xmlns:xades on it, xmlns:ds on each ds element, self-closing tags kept), base64 of the hex text.
   */
  signedPropertiesDigestEncoding: "hex-text" as "hex-text" | "raw",

  /** Settled (OAS signed samples): type of the second ds:Reference ([SEC 2.3.3] names the ETSI value; the samples do not). */
  signedPropertiesReferenceType: "http://www.w3.org/2000/09/xmldsig#SignatureProperties",

  /** Settled (OAS signed samples): X509IssuerName in RFC 4514 order joined with ", ". */
  issuerNameSeparator: ", ",

  /** Open: the samples write SigningTime without a zone; which clock (Saudi or UTC) is not shown. S0 compliance check. */
  signingTimeZone: "riyadh-no-suffix" as "riyadh-no-suffix" | "utc-z",

  /** Open: BR-KSA-70 allows Saudi time without "Z" or UTC with "Z"; we write Saudi time. S0 compliance check. */
  issueTimeZone: "riyadh-no-suffix" as "riyadh-no-suffix" | "utc-z",

  /** Settled (OAS signed samples): QR tag 3 is the XML issue date and time joined with "T". */
  qrTimestamp: "xml-date-T-time" as "xml-date-T-time" | "utc-z",

  /** Settled (OAS signed samples): QR tags 6 (hash) and 7 (signature) carry the base64 TEXT. */
  qrHashAndSignature: "base64-text" as "base64-text" | "raw-bytes",

  /**
   * Settled for the first document (BR-KSA-26 and both OAS samples carry it): base64 of the hex SHA-256 of "0".
   * Open: whether a chain started above counter 1 also uses it (S5, design 14 #10).
   */
  firstPreviousHash: "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==",

  /** Open (design 14 #12): default PaymentMeansCode, 10 cash for simplified, 30 credit transfer for standard. */
  paymentMeansDefault: { simplified: "10", standard: "30" } as const,

  /**
   * Open (design 14 #11, rounding): line TaxAmount = round_half_up(line net x rate) on the net BEFORE the document
   * discount, RoundingAmount = net + that VAT (the OAS samples agree on lines without discount). Document totals stay as
   * totals.ts computes them (VAT rounded once per group).
   */
  lineVatBasis: "line-net-before-document-discount" as const,
} as const;

export type UnverifiedStatus = "settled" | "open";

/** Per point: where it lives, its status, and what settled it or will. unverified.test.ts keeps it complete. */
export const UNVERIFIED_POINTS: Record<keyof typeof ZATCA_UNVERIFIED | "envBaseUrls" | "envTemplateNames" | "binarySecurityToken", { where: string; status: UnverifiedStatus; by: string }> = {
  envBaseUrls: { where: "env.ts ZATCA_ENV.*.baseUrl", status: "open", by: "sandbox URL settled by OAS servers; simulation and core still third-party" },
  envTemplateNames: { where: "env.ts ZATCA_ENV.*.csrTemplateName", status: "open", by: "S0 compliance CSID on the sandbox" },
  binarySecurityToken: { where: "cert.ts certificateFromBinarySecurityToken()", status: "settled", by: "OAS compliance response example" },
  csrTemplateNameType: { where: "csr.ts templateNameValue()", status: "settled", by: "OAS sample CSR" },
  csrApiEncoding: { where: "csr.ts csrForApi()", status: "settled", by: "OAS compliance request example" },
  certDigestInput: { where: "sign.ts certificateDigest()", status: "settled", by: "OAS signed samples" },
  certDigestEncoding: { where: "sign.ts certificateDigest()", status: "settled", by: "OAS signed samples" },
  signedPropertiesDigestEncoding: { where: "sign.ts signedPropertiesDigest()", status: "settled", by: "OAS signed sample" },
  signedPropertiesReferenceType: { where: "sign.ts ublExtensionsXml()", status: "settled", by: "OAS signed samples" },
  issuerNameSeparator: { where: "cert.ts issuerNameText()", status: "settled", by: "OAS signed samples" },
  signingTimeZone: { where: "sign.ts signingTimeText()", status: "open", by: "S0 compliance check" },
  issueTimeZone: { where: "xml.ts issueDateTime()", status: "open", by: "S0 compliance check" },
  qrTimestamp: { where: "qr.ts qrTimestamp()", status: "settled", by: "OAS signed samples" },
  qrHashAndSignature: { where: "qr.ts buildZatcaQr()", status: "settled", by: "OAS signed samples" },
  firstPreviousHash: { where: "hash.ts FIRST_PREVIOUS_HASH", status: "settled", by: "BR-KSA-26 and OAS samples (chain start above 1: S5)" },
  paymentMeansDefault: { where: "xml.ts paymentMeansCode()", status: "open", by: "S0 compliance check" },
  lineVatBasis: { where: "xml.ts lineTaxTotal()", status: "open", by: "S0 compliance check with a document discount" },
};
