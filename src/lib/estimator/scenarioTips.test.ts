import { describe, it, expect } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { SCENARIO_TIPS } from "./scenarioTips";

describe("scenario tips", () => {
  it("are held to two sentences and 160 characters", () => {
    for (const [k, v] of Object.entries(SCENARIO_TIPS)) expect(tipTextProblems(v), k).toEqual([]);
  });
});
