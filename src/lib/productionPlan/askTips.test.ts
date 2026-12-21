import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { ASK_TIPS } from "./askTips";

describe("ASK_TIPS", () => {
  it("keeps every explanation short", () => {
    for (const [key, text] of Object.entries(ASK_TIPS)) expect(tipTextProblems(text), key).toEqual([]);
  });
});
