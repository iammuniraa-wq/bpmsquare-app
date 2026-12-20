import { describe, expect, it } from "vitest";
import { applyTransform } from "./transforms";

describe("clean-ups", () => {
  it("reads a P.O. box and a postcode out of one address line, in English and Arabic", () => {
    expect(applyTransform("po_box", "P.O Box 7027 Dammam 31462 Saudi Arabia")).toBe("7027");
    expect(applyTransform("postcode", "P.O Box 70271 Dammam 31462 Saudi Arabia", "5")).toBe("31462");
    expect(applyTransform("po_box", "صندوق البريد: 31986  الرمز البريدي : 31952 الخبر")).toBe("31986");
    expect(applyTransform("postcode", "صندوق البريد: 31986  الرمز البريدي : 31952 الخبر", "5")).toBe("31952");
    expect(applyTransform("po_box", "Prince Majid St, Al Khubar")).toBeNull();
  });
  it("writes phones in international form and keeps only the first of several", () => {
    expect(applyTransform("phone", "013-805-2514/805-2518", "966")).toBe("+966138052514");
    expect(applyTransform("phone", "0597054827", "966")).toBe("+966597054827");
    expect(applyTransform("phone", "966590000613", "966")).toBe("+966590000613");
    expect(applyTransform("phone", "+966 54 163 0849", "966")).toBe("+966541630849");
    expect(applyTransform("phone", "00966138577119", "966")).toBe("+966138577119");
  });
  it("keeps only a VAT-shaped number", () => {
    expect(applyTransform("tax_id_15", "310548141400003")).toBe("310548141400003");
    expect(applyTransform("tax_id_15", "CR : 2050145103")).toBeNull();
    expect(applyTransform("tax_id_15", "Khalifa Al Mulheim")).toBeNull();
  });
  it("does the small ones", () => {
    expect(applyTransform("digits", "CR : 2050145103")).toBe("2050145103");
    expect(applyTransform("first_of_list", "a@x.com; b@y.com")).toBe("a@x.com");
    expect(applyTransform("yes_no", "1")).toBe("Yes");
    expect(applyTransform("upper", "sar")).toBe("SAR");
    expect(applyTransform(null, 12)).toBe(12);
  });
});
