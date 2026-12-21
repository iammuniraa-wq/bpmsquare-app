import { describe, expect, it } from "vitest";
import { dailyDueSince, isUnfinished, readbackSchedule, turnOrder, type RunLite } from "./schedule";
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

describe("turnOrder", () => {
  const run = (entity: string, started_at: string, watermark: string | null = null, status = "succeeded"): RunLite => ({ entity, status, started_at, watermark });
  const E = [{ key: "contacts", schedule: "daily" }, { key: "products", schedule: "daily" }, { key: "orders", schedule: "daily" }, { key: "projects", schedule: "hourly" }, { key: "vendors", schedule: "off" }] as const;

  it("the nightly turn takes everything due, hourly first", () => {
    expect(turnOrder(E, [])).toEqual(["projects", "contacts", "products", "orders"]);
  });
  it("what a long read kept from starting goes before that read continues", () => {
    expect(turnOrder(E, [run("contacts", "2026-12-21T02:00:01Z", "k|pcbs|"), run("products", "2026-12-21T02:01:10Z", "n|pcbs|ab1|700")])).toEqual(["projects", "orders", "products"]);
  });
  it("only the newest run of an entity counts, and the longest waiting continues first", () => {
    const runs = [run("products", "2026-12-21T04:00:00Z", "n|pcbs|ab1|900"), run("orders", "2026-12-21T03:00:00Z", "p||2026-12-21T03:00:00.000Z|4|200"), run("products", "2026-12-21T02:01:00Z", "n|pcbs|ab1|"), run("contacts", "2026-12-21T02:00:00Z", "k|pcbs|")];
    expect(turnOrder(E, runs)).toEqual(["projects", "orders", "products"]);
  });
  it("nothing is due once every read finished, and a failed or running one waits for the next night", () => {
    const runs = [run("contacts", "2026-12-21T02:00:00Z", "k|pcbs|"), run("products", "2026-12-21T02:01:00Z", null, "failed"), run("orders", "2026-12-21T02:02:00Z", null, "running")];
    expect(turnOrder(E, runs)).toEqual(["projects"]);
  });
  it("the nightly reads become due at 02:00 UTC", () => {
    expect(dailyDueSince(new Date("2026-12-21T01:59:59Z"))).toBe("2026-12-20T02:00:00.000Z");
    expect(dailyDueSince(new Date("2026-12-21T02:00:00Z"))).toBe("2026-12-21T02:00:00.000Z");
    expect(dailyDueSince(new Date("2027-01-01T00:30:00Z"))).toBe("2026-12-31T02:00:00.000Z");
  });
  it("tells a stopped read from a finished one", () => {
    expect([null, "", "k|pcbs|", "n|pcbs|ab1|", "2026-12-21T00:00:00Z", "d|2026-12-21T00:00:00.000Z|x"].map(isUnfinished)).toEqual([false, false, false, false, false, false]);
    expect(["k|pcbs|C2", "n|pcbs|ab1|700"].map(isUnfinished)).toEqual([true, true]);
  });
});
