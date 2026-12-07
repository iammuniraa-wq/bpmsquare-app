import { describe, expect, it } from "vitest";
import { createElement as create, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import FileDrop from "./FileDrop";
import { filterFiles, matchesAccept } from "./fileDropFilter";

const createElement = create as unknown as (c: unknown, p: object | null, ...kids: unknown[]) => ReactElement;
const file = (name: string, size = 1000) => ({ name, size }) as File;

describe("filterFiles", () => {
  const opts = { accept: ".pdf,.dxf,.dwg", maxBytes: 50 * 1024 * 1024 };
  it("keeps files on the accept list, whatever the case", () => {
    const out = filterFiles([file("A.PDF"), file("b.dxf"), file("c.dwg")], opts);
    expect(out.accepted.map((f) => f.name)).toEqual(["A.PDF", "b.dxf", "c.dwg"]);
    expect(out.rejected).toEqual([]);
  });
  it("turns away a type that is not listed, an empty file and an oversize one, each with its reason", () => {
    const out = filterFiles([file("x.svg"), file("e.pdf", 0), file("big.pdf", 51 * 1024 * 1024), file("ok.pdf")], opts);
    expect(out.accepted.map((f) => f.name)).toEqual(["ok.pdf"]);
    expect(out.rejected.map((r) => [r.name, r.reason])).toEqual([["x.svg", "This file type is not accepted"], ["e.pdf", "The file is empty"], ["big.pdf", "Larger than 50 MB"]]);
  });
  it("takes only the first file when it is a single-file zone", () => {
    const out = filterFiles([file("a.pdf"), file("b.pdf")], { ...opts, multiple: false });
    expect(out.accepted).toHaveLength(1);
    expect(out.rejected[0].reason).toBe("Only one file at a time");
  });
  it("accepts anything when no list is given", () => expect(matchesAccept("a.zip", undefined)).toBe(true));
});

describe("FileDrop markup", () => {
  const html = renderToString(createElement(FileDrop, { onFiles: () => {}, accept: ".pdf", formats: ["PDF"], ariaLabel: "Add drawing files", maxBytes: 50 * 1024 * 1024 }));
  it("keeps one real file input, named and visually hidden, inside the label", () => {
    expect(html.match(/type="file"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Add drawing files"');
    expect(html).toMatch(/<label[^>]*for="[^"]+"/);
    expect(html).toContain("opacity:0");
    expect(html).toContain("width:1px");
  });
  it("shows the format chips and the size limit", () => {
    expect(html).toContain("PDF");
    expect(html).toContain("Up to 50 MB each");
  });
});
