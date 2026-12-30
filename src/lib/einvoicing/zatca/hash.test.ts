import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { c14nLite, parseXml, XmlError } from "./c14n";
import { FIRST_PREVIOUS_HASH, hashedPart, invoiceHash } from "./hash";
import { ZATCA_UNVERIFIED } from "./unverified";

const fixture = (name: string) => readFileSync(join(__dirname, "__fixtures__", name), "utf8");
const samples = JSON.parse(fixture("oas-samples.json")) as Record<"standard" | "simplified", { invoiceHash: string; uuid: string }>;

describe("invoice hash on ZATCA's own signed samples (Integration Sandbox OpenAPI examples)", () => {
  it("reproduces the invoiceHash and the first DigestValue of the standard sample", () => {
    const xml = fixture("oas-standard-invoice.xml");
    expect(invoiceHash(xml)).toBe(samples.standard.invoiceHash);
    expect(xml).toContain(`<ds:DigestValue>${samples.standard.invoiceHash}</ds:DigestValue>`);
  });

  it("reproduces the invoiceHash of the simplified sample", () => {
    expect(invoiceHash(fixture("oas-simplified-invoice.xml"))).toBe(samples.simplified.invoiceHash);
  });

  it("leaves out the extensions, the signature and the QR reference, and nothing else", () => {
    const part = hashedPart(fixture("oas-simplified-invoice.xml"));
    expect(part).not.toContain("UBLExtensions");
    expect(part).not.toContain("<cac:Signature>");
    expect(part).not.toContain("<cbc:ID>QR</cbc:ID>");
    expect(part).toContain("<cbc:ID>PIH</cbc:ID>");
    expect(part.startsWith("<Invoice xmlns=")).toBe(true);
  });
});

describe("first previous hash", () => {
  it("is base64 of the hex SHA-256 of \"0\" (and ZATCA's samples carry it as PIH)", () => {
    const derived = Buffer.from(createHash("sha256").update("0").digest("hex"), "utf8").toString("base64");
    expect(FIRST_PREVIOUS_HASH).toBe(derived);
    expect(ZATCA_UNVERIFIED.firstPreviousHash).toBe(derived);
    expect(fixture("oas-standard-invoice.xml")).toContain(`mimeCode="text/plain">${derived}<`);
  });
});

describe("c14nLite", () => {
  it("sorts namespace declarations and attributes, expands empty elements, drops the declaration", () => {
    const xml = `<?xml version="1.0"?>\n<r xmlns:b="urn:b" b:z="1" a="2" xmlns="urn:d" xmlns:a="urn:a"><e/><b:x a:q="3" c="4"/></r>`;
    expect(c14nLite(xml)).toBe(`<r xmlns="urn:d" xmlns:a="urn:a" xmlns:b="urn:b" a="2" b:z="1"><e></e><b:x c="4" a:q="3"></b:x></r>`);
  });

  it("writes a namespace declaration only where it changes", () => {
    expect(c14nLite(`<r xmlns:a="urn:a"><a:x xmlns:a="urn:a"><y xmlns:a="urn:b"/></a:x></r>`)).toBe(
      `<r xmlns:a="urn:a"><a:x><y xmlns:a="urn:b"></y></a:x></r>`,
    );
  });

  it("escapes as C14N says and normalises line ends", () => {
    expect(c14nLite(`<r a="x&quot;&lt;&#9;&#10;'">a &amp; b &gt; c &lt; d\r\ne&#13;</r>`)).toBe(
      `<r a="x&quot;&lt;&#x9;&#xA;'">a &amp; b &gt; c &lt; d\ne&#xD;</r>`,
    );
    expect(c14nLite(`<r a="1\n2"/>`)).toBe(`<r a="1 2"></r>`);
  });

  it("keeps whitespace text exactly, inside the root", () => {
    expect(c14nLite(`<r>\n  <a> x </a>\n</r>\n`)).toBe(`<r>\n  <a> x </a>\n</r>`);
  });

  it("refuses what it does not handle instead of guessing", () => {
    expect(() => parseXml(`<r><!-- c --></r>`)).toThrow(XmlError);
    expect(() => parseXml(`<r><![CDATA[x]]></r>`)).toThrow(XmlError);
    expect(() => parseXml(`<!DOCTYPE r><r/>`)).toThrow(XmlError);
    expect(() => parseXml(`<r><?pi x?></r>`)).toThrow(XmlError);
    expect(() => parseXml(`<r>&nbsp;</r>`)).toThrow(XmlError);
    expect(() => parseXml(`<a:r/>`)).toThrow(XmlError);
    expect(() => parseXml(`<r><a></b></r>`)).toThrow(XmlError);
    expect(() => parseXml(`<r/><s/>`)).toThrow(XmlError);
  });
});

describe("ZATCA's cleared XML from the live sandbox (S0)", () => {
  it("parses, and hashes to the hash of the document we sent; its stamped QR carries our hash and issue time", () => {
    const sent = fixture("sandbox-sent-standard.xml");
    const cleared = fixture("sandbox-cleared-standard.xml");
    expect(invoiceHash(cleared)).toBe(invoiceHash(sent));
    const qr = Buffer.from(cleared.match(/<cbc:ID>QR<\/cbc:ID>[\s\S]*?mimeCode="text\/plain">([^<]*)</)![1], "base64");
    expect(qr.includes(Buffer.from(invoiceHash(sent)))).toBe(true);
    const issue = `${sent.match(/<cbc:IssueDate>([^<]*)/)![1]}T${sent.match(/<cbc:IssueTime>([^<]*)/)![1]}`;
    expect(qr.includes(Buffer.from(issue))).toBe(true);
  });
});
