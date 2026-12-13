import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { READ_TIPS } from "./tips";

describe("tender read tips", () => {
  it.each(Object.entries(READ_TIPS))("%s stays within the InfoTip limit", (_k, text) => {
    expect(tipTextProblems(text)).toEqual([]);
  });
});
