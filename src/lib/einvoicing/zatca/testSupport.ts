import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { bitString, derToPem, explicit, ia5, integer, oid, seq, set, time, utf8 } from "./der";
import type { EinvoiceSeller } from "../rules";
import { ECDSA_SHA256_ALGORITHM, OID } from "./csr";

// Imported by tests only. Stands in for ZATCA's CA so signing, certificate digests and QR tag 9 can be exercised with no
// network: a certificate over the unit's own public key, issued by a throw-away CA key, with an issuer shaped like
// ZATCA's (DC=local, DC=gov, DC=extgazt, CN=...). The real certificate arrives from the compliance-CSID call.

export type TestCa = { privateKeyPem: string; publicKeyDer: Buffer };

export function makeTestCa(): TestCa {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "secp256k1" });
  return {
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyDer: publicKey.export({ type: "spki", format: "der" }),
  };
}

const rdn = (type: string, value: Buffer) => set(seq(oid(type), value));

export function issueTestCertificate(opts: {
  subjectPublicKeyDer: Buffer;
  ca: TestCa;
  serial?: bigint;
  commonName?: string;
  notBefore?: Date;
  notAfter?: Date;
}): { der: Buffer; pem: string } {
  const issuer = seq(
    rdn(OID.domainComponent, ia5("local")),
    rdn(OID.domainComponent, ia5("gov")),
    rdn(OID.domainComponent, ia5("extgazt")),
    rdn(OID.commonName, utf8("TSZEINVOICE-SubCA-1")),
  );
  const subject = seq(rdn(OID.countryName, utf8("SA")), rdn(OID.commonName, utf8(opts.commonName ?? "BPM-Test-0000")));
  const tbs = seq(
    explicit(0, integer(2)),
    integer(opts.serial ?? BigInt("2475382886904809774818644480820936050208702411")),
    ECDSA_SHA256_ALGORITHM(),
    issuer,
    seq(time(opts.notBefore ?? new Date("2026-01-01T00:00:00Z")), time(opts.notAfter ?? new Date("2031-01-01T00:00:00Z"))),
    subject,
    opts.subjectPublicKeyDer,
  );
  const signature = sign("sha256", tbs, { key: opts.ca.privateKeyPem, dsaEncoding: "der" });
  const der = seq(tbs, ECDSA_SHA256_ALGORITHM(), bitString(signature));
  return { der, pem: derToPem(der, "CERTIFICATE") };
}

export const publicKeyObject = (spkiDer: Buffer) => createPublicKey({ key: spkiDer, format: "der", type: "spki" });

/** ZATCA's sample seller (the data of the Integration Sandbox examples). */
export const TEST_SELLER: EinvoiceSeller = {
  key: "entity-1",
  name: "Maximum Speed Tech Supply LTD",
  name_ar: "شركة توريد التكنولوجيا بأقصى سرعة المحدودة",
  vat_number: "399999999900003",
  crn: "1010010000",
  address: { building_number: "2322", street: "Prince Sultan", district: "Al-Murabba", city: "Riyadh", postal_code: "23333", country: "SA" },
};
