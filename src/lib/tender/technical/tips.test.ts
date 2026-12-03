import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { tipTextProblems } from "@/lib/infoTip";
import { BID_PENDING_LINE, BID_TIPS } from "./tips";

const ROOT = path.resolve(__dirname, "../../../..");

describe("the technical bid explanations", () => {
  it.each(Object.entries(BID_TIPS))("%s fits behind an i", (_key, text) => {
    expect(tipTextProblems(text)).toEqual([]);
  });

  it("the pending line on the screen is the one the server answers with", () => {
    expect(readFileSync(path.join(ROOT, "src/lib/tender/technical/gate.ts"), "utf8")).toContain(`PENDING_TECHNICAL = "${BID_PENDING_LINE}"`);
  });
});
