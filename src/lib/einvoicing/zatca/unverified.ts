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

  /** Accepted by the sandbox (S0, no warning): SigningTime in Saudi time without a zone, the samples' form. */
  signingTimeZone: "riyadh-no-suffix" as "riyadh-no-suffix" | "utc-z",

  /** Accepted by the sandbox (S0, no warning): IssueTime in Saudi time without "Z" (BR-KSA-70 also allows UTC with "Z"). */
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

  /** Accepted by the sandbox (S0): default PaymentMeansCode 10 (cash) for simplified, 30 (credit transfer) for standard. */
  paymentMeansDefault: { simplified: "10", standard: "30" } as const,

  /**
   * Accepted by the sandbox (S0, design 14 #11): line TaxAmount = round_half_up(line net x rate) on the net BEFORE the
   * document discount, RoundingAmount = net + that VAT; document VAT rounded once per group (totals.ts). Passed with a
   * 10% discount over S, Z and E lines, and with line VAT summing one halala below the group VAT.
   */
  lineVatBasis: "line-net-before-document-discount" as const,
} as const;

export type UnverifiedStatus = "settled" | "accepted" | "open";

/**
 * Per point: where it lives, its status, and what settled it or will. "settled" = reproduced byte for byte from ZATCA's
 * own samples or answered by a live call; "accepted" = the sandbox took it with no warning (Simulation is stricter, so
 * these are re-checked there); "open" = still to be settled. unverified.test.ts keeps the list complete.
 */
export const UNVERIFIED_POINTS: Record<keyof typeof ZATCA_UNVERIFIED | "envBaseUrls" | "envTemplateNames" | "binarySecurityToken", { where: string; status: UnverifiedStatus; by: string }> = {
  envBaseUrls: { where: "env.ts ZATCA_ENV.*.baseUrl", status: "open", by: "sandbox settled live (S0); simulation and core still third-party" },
  envTemplateNames: { where: "env.ts ZATCA_ENV.*.csrTemplateName", status: "open", by: "sandbox TSTZATCA settled live (S0); PREZATCA and ZATCA at Simulation onboarding" },
  binarySecurityToken: { where: "cert.ts certificateFromBinarySecurityToken()", status: "settled", by: "OAS example and live S0 (decodes to a certificate for our key)" },
  csrTemplateNameType: { where: "csr.ts templateNameValue()", status: "settled", by: "OAS sample CSR and live S0 (CSID issued)" },
  csrApiEncoding: { where: "csr.ts csrForApi()", status: "settled", by: "OAS example and live S0" },
  certDigestInput: { where: "sign.ts certificateDigest()", status: "settled", by: "OAS signed samples" },
  certDigestEncoding: { where: "sign.ts certificateDigest()", status: "settled", by: "OAS signed samples" },
  signedPropertiesDigestEncoding: { where: "sign.ts signedPropertiesDigest()", status: "settled", by: "OAS signed sample" },
  signedPropertiesReferenceType: { where: "sign.ts ublExtensionsXml()", status: "settled", by: "OAS signed samples" },
  issuerNameSeparator: { where: "cert.ts issuerNameText()", status: "settled", by: "OAS signed samples and ZATCA's cleared XML (S0)" },
  signingTimeZone: { where: "sign.ts signingTimeText()", status: "accepted", by: "live S0, no warning; recheck on Simulation" },
  issueTimeZone: { where: "xml.ts issueDateTime()", status: "accepted", by: "live S0, no warning; recheck on Simulation" },
  qrTimestamp: { where: "qr.ts qrTimestamp()", status: "settled", by: "OAS signed samples and ZATCA's stamped QR (S0)" },
  qrHashAndSignature: { where: "qr.ts buildZatcaQr()", status: "settled", by: "OAS signed samples; live S0 cross-checks tags 6 and 7" },
  firstPreviousHash: { where: "hash.ts FIRST_PREVIOUS_HASH", status: "settled", by: "BR-KSA-26 and OAS samples; a chain starting at counter 42 cleared live in the S5 sandbox run" },
  paymentMeansDefault: { where: "xml.ts paymentMeansCode()", status: "accepted", by: "live S0, no warning" },
  lineVatBasis: { where: "xml.ts lineTaxTotal()", status: "accepted", by: "live S0 with discount and a one-halala difference" },
};
