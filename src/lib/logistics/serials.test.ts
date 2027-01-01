import { describe, expect, it } from "vitest";
import { parseSerials } from "./serials";

describe("serial numbers", () => {
  it("reads one per line or comma, keeping repeats for the database to refuse", () => {
    expect(parseSerials("A1\nA2, A3;\n\n A1 ")).toEqual(["A1", "A2", "A3", "A1"]);
    expect(parseSerials(["B1", " "])).toEqual(["B1"]);
    expect(parseSerials(null)).toEqual([]);
  });
});
