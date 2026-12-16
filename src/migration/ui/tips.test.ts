import { describe, expect, it } from "vitest";
import { tipTextProblems } from "../host/ui";
import { TIPS } from "./tips";

describe("explanations of the list, project and panel screens", () => {
  it("are at most two short sentences and 160 characters", () => {
    const bad = Object.entries(TIPS).flatMap(([id, text]) => tipTextProblems(text).map((p) => `${id}: ${p}`));
    expect(bad).toEqual([]);
  });
  it("use the product's words", () => {
    for (const text of Object.values(TIPS)) expect(text).not.toMatch(/\b(staging|entity|payload|ETL|tenant)\b/i);
  });
});
