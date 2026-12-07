import { describe, expect, it } from "vitest";
import { readbackSchedule } from "./schedule";
import { formatDone, formatProgress } from "./pure";

describe("readbackSchedule", () => {
  const progress = formatProgress({ since: null, passStart: "2026-12-07T00:00:00.000Z", req: 0, last: "A" });
  it("keeps an entity's own schedule", () => {
    expect(readbackSchedule("hourly", "off", null)).toBe("hourly");
    expect(readbackSchedule("off", "hourly", progress)).toBe("off");
  });
  it("is nightly by default, even when the connector is hourly", () => {
    expect(readbackSchedule(undefined, "hourly", formatDone("2026-12-07T00:00:00.000Z"))).toBe("daily");
    expect(readbackSchedule(undefined, undefined, null)).toBe("daily");
  });
  it("continues hourly while the first load is unfinished", () => {
    expect(readbackSchedule(undefined, "daily", progress)).toBe("hourly");
  });
  it("stays off when the connector is off", () => {
    expect(readbackSchedule(undefined, "off", progress)).toBe("off");
  });
});
