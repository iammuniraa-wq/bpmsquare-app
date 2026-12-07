import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { CAD_TIPS } from "./tips";

describe("the Extraction tab's explanations", () => {
  it.each(Object.entries(CAD_TIPS))("%s holds to the InfoTip limit", (_k, text) => {
    expect(tipTextProblems(text)).toEqual([]);
  });
});
