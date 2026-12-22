import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { QUALITY_TIPS } from "./tips";

describe("quality tips", () => {
  it("each fits behind an i", () => {
    for (const [key, text] of Object.entries(QUALITY_TIPS)) expect(tipTextProblems(text), key).toEqual([]);
  });
});
