import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { EXCLUDE_TIP } from "./reportExclusionTips";

describe("report exclusion explanation fits behind an i", () => {
  it("is short enough", () => expect(tipTextProblems(EXCLUDE_TIP)).toEqual([]));
});
