import { describe, expect, it } from "vitest";
import { ageSummary, agesProblem, areaMm2, densityKgM3, dueDate, sampleStatus, strengthMpa, type SampleBasis } from "./strength";

const sample: SampleBasis = { specimen: "cylinder", diameter_mm: 150, height_mm: 300, cast_date: "2026-12-01", ages: [7, 28], specimens_per_age: 2, required_mpa: 40 };
const rows = (age: number, ...v: number[]) => v.map((strength_mpa, i) => ({ age_days: age, specimen_no: i + 1, strength_mpa }));

describe("strength", () => {
  it("calculates a cylinder and a cube", () => {
    const a = areaMm2(sample);
    expect(Math.round(a * 100) / 100).toBe(17671.46);
    expect(strengthMpa(762.79, a)).toBe(43.17);
    expect(areaMm2({ specimen: "cube", side_mm: 150 })).toBe(22500);
    expect(densityKgM3(8100, 22500, 150)).toBe(2400);
  });
  it("gives due dates and the state of each age", () => {
    expect(dueDate("2026-12-28", 7)).toBe("2027-01-04");
    const s = ageSummary(sample, rows(7, 30), "2026-12-29");
    expect(s[0]).toMatchObject({ age: 7, due: "2026-12-08", state: "partial", average: 30 });
    expect(s[1]).toMatchObject({ state: "due", average: null });
    expect(ageSummary(sample, [], "2026-12-09")[0].state).toBe("overdue");
    expect(ageSummary(sample, [], "2026-12-02")[0].state).toBe("waiting");
  });
  it("is decided only by the complete last age, on the average", () => {
    expect(sampleStatus(sample, rows(7, 10, 10))).toBe("open");
    expect(sampleStatus(sample, rows(28, 50))).toBe("open");
    expect(sampleStatus(sample, rows(28, 39, 41))).toBe("passed");
    expect(sampleStatus(sample, rows(28, 39, 40.9))).toBe("failed");
  });
  it("refuses ages that are not ascending days", () => {
    expect(agesProblem([3, 7, 28])).toBeNull();
    for (const bad of [[], [7, 3], [3, 3], [0], [366], [1, 2, 3, 4, 5, 6, 7]]) expect(agesProblem(bad)).not.toBeNull();
  });
});
