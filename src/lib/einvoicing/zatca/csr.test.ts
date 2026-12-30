import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicKey, verify, X509Certificate } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bitStringBytes, children, decodeOid, derToPem, integer, oid, pemToDer, printable, readTlv, seq, set, TAG, time, utf8, type Tlv } from "./der";
import {
  buildCsr, certificationRequestInfo, csrForApi, CsrInputError, egsSerialNumber, generateUnitKeyPair, loadPrivateKey,
  OID, templateNameValue, unitCommonName, type CsrInput,
} from "./csr";
import { ZATCA_ENV } from "./env";
import { ZATCA_UNVERIFIED } from "./unverified";
import { issueTestCertificate, makeTestCa } from "./testSupport";

const INPUT: CsrInput = {
  environment: "sandbox",
  commonName: "BPM-Riyadh-AB12",
  organizationName: "Maximum Speed Tech Supply LTD",
  organizationUnit: "Riyadh Branch",
  egsSerial: "1-BPMSquare|2-1.0|3-8d7e8a41-6f3c-4b6e-9a1d-2f5c3e4b7a90",
  vatNumber: "399999999900003",
  invoiceTypes: "1100",
  location: "RRRD2929",
  industry: "Supply activities",
};

type Attr = { oid: string; tag: number; value: string };

function readName(name: Tlv): Attr[] {
  return children(name.value).flatMap((rdn) =>
    children(rdn.value).map((atv) => {
      const [type, value] = children(atv.value);
      return { oid: decodeOid(type.value), tag: value.tag, value: value.value.toString("utf8") };
    }),
  );
}

function parseCsr(der: Buffer) {
  const [info, alg, sig] = children(readTlv(der).value);
  const [version, subject, spki, attrs] = children(info.value);
  const [attr] = children(attrs.value);
  const [attrType, attrValues] = children(attr.value);
  const [extensions] = children(attrValues.value);
  const exts = children(extensions.value).map((e) => {
    const [id, value] = children(e.value);
    return { id: decodeOid(id.value), value: readTlv(value.value) };
  });
  const san = exts.find((e) => e.id === OID.subjectAltName)!;
  const [dirNameTagged] = children(san.value.value);
  const [dirName] = children(dirNameTagged.value);
  return {
    info, alg: decodeOid(children(alg.value)[0].value), sig: bitStringBytes(sig), version: version.value[0], subject: readName(subject),
    spki: spki.raw, attrType: decodeOid(attrType.value), exts, sanTag: dirNameTagged.tag, san: readName(dirName),
    template: exts.find((e) => e.id === OID.certificateTemplateName)!.value,
  };
}

function hasOpenssl(): boolean {
  try {
    execFileSync("openssl", ["version"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

describe("DER writer", () => {
  it("encodes OIDs, integers, lengths and sorted SETs as X.690 says", () => {
    expect(oid("1.2.840.10045.2.1").toString("hex")).toBe("06072a8648ce3d0201");
    expect(oid("0.9.2342.19200300.100.1.1").toString("hex")).toBe("060a0992268993f22c640101");
    expect(decodeOid(oid("1.3.6.1.4.1.311.20.2").subarray(2))).toBe("1.3.6.1.4.1.311.20.2");
    expect(integer(0).toString("hex")).toBe("020100");
    expect(integer(128).toString("hex")).toBe("02020080");
    expect(integer(Buffer.from([0, 0, 1])).toString("hex")).toBe("020101");
    expect(seq(Buffer.alloc(200)).subarray(0, 3).toString("hex")).toBe("3081c8");
    expect(seq(Buffer.alloc(300)).subarray(0, 4).toString("hex")).toBe("3082012c");
    expect(set(utf8("b"), utf8("a")).equals(set(utf8("a"), utf8("b")))).toBe(true);
    expect(time(new Date("2026-12-30T10:20:30Z")).toString("ascii").slice(2)).toBe("261230102030Z");
    expect(time(new Date("2051-01-01T00:00:00Z"))[0]).toBe(TAG.GENERALIZED_TIME);
    expect(() => printable("مرحبا")).toThrow();
    expect(pemToDer(derToPem(Buffer.from("hello"), "X")).toString()).toBe("hello");
  });
});

describe("unit key pair", () => {
  it("is secp256k1, PKCS#8, with an 88-byte public key", () => {
    const kp = generateUnitKeyPair();
    expect(kp.privateKeyPem).toContain("-----BEGIN PRIVATE KEY-----");
    expect(kp.publicKeyDer.length).toBe(88);
    expect(loadPrivateKey(kp.privateKeyPem).asymmetricKeyDetails?.namedCurve).toBe("secp256k1");
  });
});

describe("EGS serial and common name", () => {
  it("follow the 1-|2-|3- pattern and stay ASCII", () => {
    expect(egsSerialNumber("1.0", "8D7E8A41-6F3C-4B6E-9A1D-2F5C3E4B7A90")).toBe("1-BPMSquare|2-1.0|3-8d7e8a41-6f3c-4b6e-9a1d-2f5c3e4b7a90");
    expect(egsSerialNumber("2.3")).toMatch(/^1-BPMSquare\|2-2\.3\|3-[0-9a-f-]{36}$/);
    expect(() => egsSerialNumber("1|2")).toThrow(CsrInputError);
    expect(unitCommonName("Riyadh HQ", "ab12")).toBe("BPM-RiyadhHQ-AB12");
    expect(unitCommonName("الرياض", "ab12")).toBe("BPM-Unit-AB12");
  });
});

describe("CSR", () => {
  const kp = generateUnitKeyPair();
  const csr = buildCsr(INPUT, kp.privateKeyPem);
  const p = parseCsr(csr.der);

  it("carries every field of design 4.1", () => {
    expect(csr.pem).toMatch(/^-----BEGIN CERTIFICATE REQUEST-----\n/);
    expect(p.version).toBe(0);
    expect(p.alg).toBe(OID.ecdsaWithSha256);
    expect(p.subject).toEqual([
      { oid: OID.countryName, tag: TAG.PRINTABLE_STRING, value: "SA" },
      { oid: OID.organizationalUnitName, tag: TAG.UTF8_STRING, value: "Riyadh Branch" },
      { oid: OID.organizationName, tag: TAG.UTF8_STRING, value: "Maximum Speed Tech Supply LTD" },
      { oid: OID.commonName, tag: TAG.UTF8_STRING, value: "BPM-Riyadh-AB12" },
    ]);
    expect(p.attrType).toBe(OID.extensionRequest);
    expect(p.exts.map((e) => e.id)).toEqual([OID.certificateTemplateName, OID.subjectAltName]);
    expect(p.sanTag).toBe(0xa4);
    expect(p.san.map((a) => [a.oid, a.value])).toEqual([
      [OID.surname, INPUT.egsSerial],
      [OID.userId, "399999999900003"],
      [OID.title, "1100"],
      [OID.registeredAddress, "RRRD2929"],
      [OID.businessCategory, "Supply activities"],
    ]);
    expect(p.spki.equals(kp.publicKeyDer)).toBe(true);
  });

  it("is signed by the unit key (verified with node:crypto over the request info)", () => {
    const key = createPublicKey({ key: p.spki, format: "der", type: "spki" });
    expect(verify("sha256", p.info.raw, { key, dsaEncoding: "der" }, p.sig)).toBe(true);
  });

  it("names the template of each environment", () => {
    for (const env of ["sandbox", "simulation", "production"] as const) {
      const der = buildCsr({ ...INPUT, environment: env }, kp.privateKeyPem).der;
      expect(parseCsr(der).template.value.toString("ascii")).toBe(ZATCA_ENV[env].csrTemplateName);
    }
  });

  it("template name is a UTF8String and `csr` is base64 of the PEM text (settled by ZATCA's OAS samples)", () => {
    expect(ZATCA_UNVERIFIED.csrTemplateNameType).toBe("utf8");
    expect(p.template.tag).toBe(TAG.UTF8_STRING);
    expect(templateNameValue("production").equals(utf8("ZATCA-Code-Signing"))).toBe(true);
    expect(ZATCA_UNVERIFIED.csrApiEncoding).toBe("base64-of-pem");
    expect(Buffer.from(csrForApi(csr), "base64").toString("utf8")).toBe(csr.pem);
  });

  it("has the same structure as ZATCA's own sample CSR (same OIDs, string types and order)", () => {
    const sample = parseCsr(pemToDer(readFileSync(join(__dirname, "__fixtures__", "oas-compliance-sample.csr"), "utf8")));
    const shape = (x: ReturnType<typeof parseCsr>) => ({
      version: x.version, alg: x.alg, attrType: x.attrType, sanTag: x.sanTag, templateTag: x.template.tag,
      subject: x.subject.map((a) => [a.oid, a.tag]), san: x.san.map((a) => [a.oid, a.tag]), exts: x.exts.map((e) => e.id), spkiLength: x.spki.length,
    });
    expect(shape(p)).toEqual(shape(sample));
    expect(sample.template.value.toString("utf8")).toBe("ZATCA-Code-Signing");
    expect(sample.san[1].value).toBe("399999999900003");
  });

  it("is deterministic up to the signature", () => {
    const a = certificationRequestInfo(INPUT, kp.publicKeyDer);
    const b = certificationRequestInfo({ ...INPUT }, kp.publicKeyDer);
    expect(a.equals(b)).toBe(true);
    expect(a.equals(p.info.raw)).toBe(true);
  });

  it("refuses bad input", () => {
    expect(() => buildCsr({ ...INPUT, vatNumber: "123" }, kp.privateKeyPem)).toThrow(CsrInputError);
    expect(() => buildCsr({ ...INPUT, invoiceTypes: "0000" as never }, kp.privateKeyPem)).toThrow(CsrInputError);
    expect(() => buildCsr({ ...INPUT, organizationName: "  " }, kp.privateKeyPem)).toThrow(CsrInputError);
    const ed25519 = "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIHbAiJ1WBxgdNt1B6AqUbB2mWsD8j1cS2lN0LVGHgbZz\n-----END PRIVATE KEY-----\n";
    expect(() => buildCsr(INPUT, ed25519)).toThrow(CsrInputError);
  });

  it("keeps Arabic names intact as UTF-8", () => {
    const der = buildCsr({ ...INPUT, organizationName: "شركة السرعة القصوى" }, kp.privateKeyPem).der;
    expect(parseCsr(der).subject[2].value).toBe("شركة السرعة القصوى");
  });

  it.skipIf(!hasOpenssl())("equals what `openssl req` builds from ZATCA's sample config with the same key, and openssl verifies ours", () => {
    const dir = mkdtempSync(join(tmpdir(), "zatca-csr-"));
    try {
      const keyFile = join(dir, "key.pem");
      const cnf = join(dir, "csr.cnf");
      const ours = join(dir, "ours.csr");
      const theirs = join(dir, "theirs.csr");
      writeFileSync(keyFile, kp.privateKeyPem);
      writeFileSync(ours, csr.pem);
      writeFileSync(cnf, [
        "oid_section = OIDs",
        "[ OIDs ]",
        "certificateTemplateName = 1.3.6.1.4.1.311.20.2",
        "[ req ]",
        "prompt = no",
        "utf8 = yes",
        "default_md = sha256",
        "req_extensions = req_ext",
        "distinguished_name = dn",
        "[ req_ext ]",
        `certificateTemplateName = ASN1:UTF8String:${ZATCA_ENV.sandbox.csrTemplateName}`,
        "subjectAltName = dirName:alt_names",
        "[ dn ]",
        "C = SA",
        `OU = ${INPUT.organizationUnit}`,
        `O = ${INPUT.organizationName}`,
        `CN = ${INPUT.commonName}`,
        "[ alt_names ]",
        `SN = ${INPUT.egsSerial}`,
        `UID = ${INPUT.vatNumber}`,
        `title = ${INPUT.invoiceTypes}`,
        `registeredAddress = ${INPUT.location}`,
        `businessCategory = ${INPUT.industry}`,
        "",
      ].join("\n"));
      execFileSync("openssl", ["req", "-new", "-config", cnf, "-key", keyFile, "-out", theirs], { stdio: "pipe" });
      const theirInfo = children(readTlv(pemToDer(readFileSync(theirs, "utf8"))).value)[0];
      expect(theirInfo.raw.toString("hex")).toBe(p.info.raw.toString("hex"));
      // A failed verification makes openssl exit non-zero, which throws here.
      execFileSync("openssl", ["req", "-in", ours, "-noout", "-verify"], { stdio: "pipe" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a certificate the X509 parser accepts can carry the same subject", () => {
    // Guards the subject encoding with Node's own parser (the CSR itself is not parseable by node:crypto).
    const ca = makeTestCa();
    const cert = new X509Certificate(issueTestCertificate({ subjectPublicKeyDer: kp.publicKeyDer, ca }).der);
    expect(cert.verify(createPublicKey({ key: ca.publicKeyDer, format: "der", type: "spki" }))).toBe(true);
  });
});
