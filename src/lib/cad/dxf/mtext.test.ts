import { describe, expect, it } from "vitest";
import { mtextToPlain } from "./mtext";

describe("MTEXT as plain text", () => {
  it("drops paragraph format codes such as the alignment prefix a drawing program writes", () => {
    expect(mtextToPlain("\\pxql;REQUIRED QTY.")).toBe("REQUIRED QTY.");
    expect(mtextToPlain("\\pxi-3,l4,ql,t4;1.^IALL DIMENSIONS ARE IN MM .")).toBe("1.\tALL DIMENSIONS ARE IN MM .");
    expect(mtextToPlain("\\pxt0.625;      BUILDING CO.\\P\\ptz;P.O. Box 1")).toBe("BUILDING CO.\nP.O. Box 1");
  });

  it("turns ^I into a tab and keeps \\P as a line break", () => {
    expect(mtextToPlain("\\pxql;REQUIRED QTY.  :-^I^I01")).toBe("REQUIRED QTY.  :-\t\t01");
    expect(mtextToPlain("a^Jb\\Pc")).toBe("a\nb\nc");
  });

  it("does not eat the text of an unterminated paragraph code or a caret that is not a control code", () => {
    expect(mtextToPlain("m^2 of slab")).toBe("m^2 of slab");
    expect(mtextToPlain("\\pxql")).toBe("");
  });

  it("still removes font, height, colour and width codes", () => {
    expect(mtextToPlain("{\\fArial|b1;Bold}\\Pnext")).toBe("Bold\nnext");
    expect(mtextToPlain("\\W0.8;\\A1;\\Q15;narrow")).toBe("narrow");
  });
});
