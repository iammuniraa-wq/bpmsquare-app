import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { HOME_TIPS } from "./tips";

describe("drawing-to-site home tips", () => {
  it("every explanation is held to the shared limit", () => {
    for (const [k, v] of Object.entries(HOME_TIPS)) expect(tipTextProblems(v), k).toEqual([]);
  });
});
