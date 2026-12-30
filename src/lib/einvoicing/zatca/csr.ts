import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { ZATCA_RULES } from "../rules";
import { bitString, derToPem, implicitConstructed, integer, oid, printable, explicit, octetString, seq, set, utf8 } from "./der";
import { zatcaEnv, type ZatcaEnvironment } from "./env";
import { ZATCA_UNVERIFIED } from "./unverified";

// Key pair and certificate signing request of one ZATCA unit (design 4.1, [SEC 2.2.2 table 1], [DPM 5.3]).

export const OID = {
  ecPublicKey: "1.2.840.10045.2.1",
  secp256k1: "1.3.132.0.10",
  ecdsaWithSha256: "1.2.840.10045.4.3.2",
  countryName: "2.5.4.6",
  organizationName: "2.5.4.10",
  organizationalUnitName: "2.5.4.11",
  commonName: "2.5.4.3",
  surname: "2.5.4.4",
  title: "2.5.4.12",
  businessCategory: "2.5.4.15",
  registeredAddress: "2.5.4.26",
  userId: "0.9.2342.19200300.100.1.1",
  domainComponent: "0.9.2342.19200300.100.1.25",
  extensionRequest: "1.2.840.113549.1.9.14",
  subjectAltName: "2.5.29.17",
  certificateTemplateName: "1.3.6.1.4.1.311.20.2",
} as const;

/** The invoice types a unit may issue, as the `title` flags TSCZ: standard (B2B), simplified (B2C), or both. */
export const UNIT_INVOICE_TYPES = ["1100", "1000", "0100"] as const;
export type UnitInvoiceTypes = (typeof UNIT_INVOICE_TYPES)[number];

export const SOLUTION_NAME = "BPMSquare";

export class CsrInputError extends Error {}

export type UnitKeyPair = {
  /** PKCS#8 PEM. Sealed with sealSecret() before it is stored; never returned by a route. */
  privateKeyPem: string;
  /** SubjectPublicKeyInfo DER (88 bytes for secp256k1): QR tag 8 before a certificate exists. */
  publicKeyDer: Buffer;
};

export function generateUnitKeyPair(): UnitKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "secp256k1" });
  return {
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyDer: publicKey.export({ type: "spki", format: "der" }),
  };
}

export function loadPrivateKey(pem: string): KeyObject {
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "secp256k1") {
    throw new CsrInputError("The unit key must be an EC key on secp256k1");
  }
  return key;
}

/** `1-BPMSquare|2-<version>|3-<UUID v4>`: the EGS serial number, generated once per unit [SEC 2.2.2]. */
export function egsSerialNumber(version: string, uuid: string = randomUUID()): string {
  const v = version.trim();
  if (!v || /[|]/.test(v)) throw new CsrInputError("Version must be non-empty and contain no '|'");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uuid)) throw new CsrInputError("UUID must be a v4 UUID");
  return `1-${SOLUTION_NAME}|2-${v}|3-${uuid.toLowerCase()}`;
}

/** `BPM-<short name>-<4 chars>`: unique name of the unit (CSR common name). */
export function unitCommonName(shortName: string, suffix: string = randomUUID().replace(/-/g, "").slice(0, 4)): string {
  const base = shortName.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "").slice(0, 32) || "Unit";
  return `BPM-${base}-${suffix.toUpperCase()}`;
}

export type CsrInput = {
  environment: ZatcaEnvironment;
  /** Subject CN: the unit's unique name (unitCommonName). */
  commonName: string;
  /** Subject O: the taxpayer name. */
  organizationName: string;
  /** Subject OU: the branch name (for a VAT group, the member's 10-digit TIN; VAT groups are deferred). */
  organizationUnit: string;
  /** SAN SN: egsSerialNumber(). */
  egsSerial: string;
  /** SAN UID: the 15-digit VAT number. In the sandbox a dummy number is fine, but every document must then use it. */
  vatNumber: string;
  /** SAN title. */
  invoiceTypes: UnitInvoiceTypes;
  /** SAN registeredAddress: preferably the National Address short address. */
  location: string;
  /** SAN businessCategory. */
  industry: string;
};

const req = (label: string, v: string, max = 128): string => {
  const t = (v ?? "").trim();
  if (!t) throw new CsrInputError(`${label} is required`);
  if (t.length > max) throw new CsrInputError(`${label} is longer than ${max} characters`);
  return t;
};

function validate(input: CsrInput): CsrInput {
  zatcaEnv(input.environment);
  const vat = (input.vatNumber ?? "").replace(/[\s-]/g, "");
  if (!ZATCA_RULES.vatNumber.test(vat)) throw new CsrInputError("VAT number must be 15 digits starting and ending with 3");
  if (!(UNIT_INVOICE_TYPES as readonly string[]).includes(input.invoiceTypes)) throw new CsrInputError("Invoice types must be 1100, 1000 or 0100");
  return {
    environment: input.environment,
    commonName: req("Common name", input.commonName, 64),
    organizationName: req("Organization name", input.organizationName, 64),
    organizationUnit: req("Organization unit", input.organizationUnit, 64),
    egsSerial: req("EGS serial", input.egsSerial, 200),
    vatNumber: vat,
    invoiceTypes: input.invoiceTypes,
    location: req("Location", input.location),
    industry: req("Industry", input.industry),
  };
}

const atv = (type: string, value: Buffer) => set(seq(oid(type), value));

/**
 * Subject in the order of ZATCA's OpenSSL sample (C, OU, O, CN). C is a PrintableString, the rest UTF8String: what
 * OpenSSL writes with its default `utf8only` string mask, so our bytes equal `openssl req` on the same config.
 */
export function subjectName(i: Pick<CsrInput, "commonName" | "organizationName" | "organizationUnit">): Buffer {
  return seq(
    atv(OID.countryName, printable(ZATCA_RULES.country)),
    atv(OID.organizationalUnitName, utf8(i.organizationUnit)),
    atv(OID.organizationName, utf8(i.organizationName)),
    atv(OID.commonName, utf8(i.commonName)),
  );
}

/** The SAN directory name, in the attribute order of the sample's `alt_names` section. */
function altNames(i: CsrInput): Buffer {
  const dirName = seq(
    atv(OID.surname, utf8(i.egsSerial)),
    atv(OID.userId, utf8(i.vatNumber)),
    atv(OID.title, utf8(i.invoiceTypes)),
    atv(OID.registeredAddress, utf8(i.location)),
    atv(OID.businessCategory, utf8(i.industry)),
  );
  // GeneralName directoryName is [4] EXPLICIT: Name is a CHOICE, which cannot be tagged implicitly.
  return seq(explicit(4, dirName));
}

/** UNVERIFIED until S0: the string type of the template name (ZATCA_UNVERIFIED.csrTemplateNameType). */
export function templateNameValue(env: ZatcaEnvironment): Buffer {
  const name = zatcaEnv(env).csrTemplateName;
  return ZATCA_UNVERIFIED.csrTemplateNameType === "utf8" ? utf8(name) : printable(name);
}

const extension = (id: string, value: Buffer) => seq(oid(id), octetString(value));

/** CertificationRequestInfo (RFC 2986): version 0, subject, public key, and the extension request attribute. */
export function certificationRequestInfo(input: CsrInput, publicKeyDer: Buffer): Buffer {
  const i = validate(input);
  const extensions = seq(
    extension(OID.certificateTemplateName, templateNameValue(i.environment)),
    extension(OID.subjectAltName, altNames(i)),
  );
  const attributes = implicitConstructed(0, [seq(oid(OID.extensionRequest), set(extensions))], true);
  return seq(integer(0), subjectName(i), publicKeyDer, attributes);
}

export const ECDSA_SHA256_ALGORITHM = () => seq(oid(OID.ecdsaWithSha256));

export type BuiltCsr = { der: Buffer; pem: string };

export function buildCsr(input: CsrInput, privateKeyPem: string): BuiltCsr {
  const key = loadPrivateKey(privateKeyPem);
  const publicKeyDer = createPublicKey(key).export({ type: "spki", format: "der" });
  const info = certificationRequestInfo(input, publicKeyDer);
  const signature = sign("sha256", info, { key, dsaEncoding: "der" });
  const der = seq(info, ECDSA_SHA256_ALGORITHM(), bitString(signature));
  return { der, pem: derToPem(der, "CERTIFICATE REQUEST") };
}

/** UNVERIFIED until S0: the `csr` field of the compliance-CSID call (ZATCA_UNVERIFIED.csrApiEncoding). */
export function csrForApi(csr: BuiltCsr): string {
  return ZATCA_UNVERIFIED.csrApiEncoding === "base64-of-der" ? csr.der.toString("base64") : Buffer.from(csr.pem, "utf8").toString("base64");
}
