import { describe, it, expect } from "vitest";
import { shouldRefreshOnReturn } from "./useRefreshOnReturn";

describe("shouldRefreshOnReturn", () => {
  it("skips a second refresh inside the gap and allows one after it", () => {
    expect(shouldRefreshOnReturn(1000, 3000)).toBe(false);
    expect(shouldRefreshOnReturn(1000, 6000)).toBe(true);
  });
});
