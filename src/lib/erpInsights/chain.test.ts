import { describe, expect, it } from "vitest";
import { MAX_CHAIN, STALLED_MESSAGE, decideNext, positionOf } from "./chain";
import { formatDone, formatProgress } from "./pure";
import { loadPartLine, loadState } from "@/app/(app)/settings/middleware/resyncLogic";

const wm = (req: number, last: string | null) => formatProgress({ since: null, passStart: "2026-12-07T00:00:00.000Z", req, last, scope: "s" });

describe("a staged first load carries on by itself", () => {
  it("orders positions by request, then by rows read inside it", () => {
    expect(positionOf(wm(0, "20000"))).toBeLessThan(positionOf(wm(0, "40000")));
    expect(positionOf(wm(0, "40000"))).toBeLessThan(positionOf(wm(1, null)));
    expect(positionOf(formatDone("2026-12-07T00:00:00.000Z"))).toBe(-1);
    expect(positionOf(null)).toBe(-1);
  });
  it("goes on while the position moves forward", () => {
    expect(decideNext({ error: null, before: wm(0, "20000"), after: wm(0, "40000"), n: 3 })).toEqual({ go: true });
    expect(decideNext({ error: null, before: null, after: wm(0, "20000"), n: 0 })).toEqual({ go: true });
  });
  it("stops when finished, on an error, when nothing moved, and after too many parts", () => {
    expect(decideNext({ error: null, before: wm(0, "1"), after: formatDone("2026-12-07T00:00:00.000Z", "s"), n: 1 })).toEqual({ go: false, stalled: null });
    expect(decideNext({ error: "boom", before: null, after: wm(0, "1"), n: 1 })).toEqual({ go: false, stalled: null });
    expect(decideNext({ error: null, before: wm(0, "20000"), after: wm(0, "20000"), n: 1 })).toEqual({ go: false, stalled: STALLED_MESSAGE });
    expect(decideNext({ error: null, before: wm(0, "1"), after: wm(0, "2"), n: MAX_CHAIN })).toMatchObject({ go: false });
  });
});

describe("the load state of a row", () => {
  const load = { percent: 25, rows: 20000, projects: { from: 1, to: 20, total: 36 }, started_at: "2026-12-07T10:00:00Z", eta_min: null };
  const now = new Date("2026-12-07T10:30:00Z");
  const run = (status: string, finished: string) => ({ status, trigger: "schedule", started_at: finished, finished_at: finished, counts: null, error: status === "failed" ? "No." : null });
  it("is running while a part reads and between parts, failed after a failure, paused when quiet", () => {
    expect(loadState({ running: true, load, last_run: null }, now)).toBe("running");
    expect(loadState({ running: false, load, last_run: run("succeeded", "2026-12-07T10:28:00Z") }, now)).toBe("running");
    expect(loadState({ running: false, load, last_run: run("failed", "2026-12-07T10:29:00Z") }, now)).toBe("failed");
    expect(loadState({ running: false, load, last_run: run("succeeded", "2026-12-07T09:00:00Z") }, now)).toBe("paused");
    expect(loadState({ running: false, load: null, last_run: null }, now)).toBe("none");
  });
  it("names the part", () => {
    expect(loadPartLine(load)).toBe("Projects 1-20 of 36");
    expect(loadPartLine({ ...load, projects: null })).toBe("Open orders");
  });
});
