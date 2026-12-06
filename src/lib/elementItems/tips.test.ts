import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { ITEM_TIPS } from "./tips";

describe("the Items tab explanations", () => {
  it("each stay inside the InfoTip limit", () => {
    for (const [key, text] of Object.entries(ITEM_TIPS)) expect(tipTextProblems(text), key).toEqual([]);
  });
});
