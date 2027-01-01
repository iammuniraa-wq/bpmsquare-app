import { describe, expect, it } from "vitest";
import { sniffUpload } from "./files";
import { parseCode, splitPackage } from "./scan";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const text = (s: string) => new TextEncoder().encode(s);

describe("Logistics uploads", () => {
  it("takes what the bytes say", () => {
    expect(sniffUpload(png, "a.png")).toEqual({ mime: "image/png", ext: "png" });
    expect(sniffUpload(text("%PDF-1.7 x"), "a.pdf")).toEqual({ mime: "application/pdf", ext: "pdf" });
  });
  it("refuses SVG and a picture that calls itself a PDF", () => {
    expect(sniffUpload(text("<svg onload=alert(1)>"), "a.svg")).toHaveProperty("error");
    expect(sniffUpload(png, "a.pdf")).toHaveProperty("error");
    expect(sniffUpload(new Uint8Array(), "a.png")).toHaveProperty("error");
  });
});

describe("scanned codes", () => {
  it("reads our own labels and leaves other codes alone", () => {
    expect(parseCode("BPM1|L|A-01-01")).toEqual({ kind: "bin", value: "A-01-01" });
    expect(parseCode("BPM1|B|SKU1|LOT 9")).toEqual({ kind: "batch", sku: "SKU1", value: "LOT 9" });
    expect(parseCode(" 6291234567890 ")).toEqual({ kind: null, value: "6291234567890" });
  });
  it("tells a package number from a document number", () => {
    expect(splitPackage("DN-0001-2")).toEqual({ ref: "DN-0001", no: 2 });
    expect(splitPackage("DN-0001")).toBeNull();
  });
});
