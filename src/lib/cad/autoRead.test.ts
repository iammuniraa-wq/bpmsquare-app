import { describe, expect, it } from "vitest";
import { AUTO_READ_STALE_MS, autoReadKey, autoReadLabel, autoReadProblem, effectiveState, shortReason, shouldAutoRead } from "./autoRead";

const SHA = "a".repeat(64);
const NOW = Date.parse("2026-12-07T10:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe("autoReadKey", () => {
  it("is the same for the same file and reader, different for another file or kind", () => {
    expect(autoReadKey("pdf", SHA)).toBe(autoReadKey("pdf", SHA.toUpperCase()));
    expect(autoReadKey("pdf", SHA)).not.toBe(autoReadKey("dxf", SHA));
    expect(autoReadKey("pdf", SHA)).not.toBe(autoReadKey("pdf", "b".repeat(64)));
  });
  it("has no key for a file without a fingerprint", () => {
    expect(autoReadKey("pdf", null)).toBeNull();
    expect(autoReadKey("pdf", "nope")).toBeNull();
  });
});

describe("shouldAutoRead", () => {
  const key = autoReadKey("pdf", SHA)!;
  it("reads a file that was never read, or a changed one", () => {
    expect(shouldAutoRead(null, key, NOW)).toBe(true);
    expect(shouldAutoRead({ read_key: "pdf:old:x", status: "read", updated_at: ago(1000) }, key, NOW)).toBe(true);
  });
  it("does not read the same file again, whatever the outcome", () => {
    for (const status of ["read", "failed", "skipped"] as const) expect(shouldAutoRead({ read_key: key, status, updated_at: ago(1000) }, key, NOW)).toBe(false);
  });
  it("waits for a running read, and restarts one that never finished", () => {
    expect(shouldAutoRead({ read_key: key, status: "reading", updated_at: ago(1000) }, key, NOW)).toBe(false);
    expect(shouldAutoRead({ read_key: key, status: "reading", updated_at: ago(AUTO_READ_STALE_MS + 1) }, key, NOW)).toBe(true);
  });
});

describe("labels", () => {
  it("says what happened", () => {
    expect(autoReadLabel({ status: "reading", lines: null, message: null, updated_at: ago(0) })).toBe("Reading the sheet…");
    expect(autoReadLabel({ status: "read", lines: 12, message: null, updated_at: ago(0) })).toBe("Read: 12 lines to review");
    expect(autoReadLabel({ status: "read", lines: 1, message: null, updated_at: ago(0) })).toBe("Read: 1 line to review");
    expect(autoReadLabel({ status: "failed", lines: null, message: "No text layer.", updated_at: ago(0) })).toBe("Could not read");
    expect(autoReadLabel({ status: "skipped", lines: null, message: null, updated_at: ago(0) })).toBeNull();
    expect(autoReadLabel(null)).toBeNull();
  });
  it("shows an unfinished read as failed", () => {
    expect(effectiveState({ status: "reading", lines: null, message: null, updated_at: ago(AUTO_READ_STALE_MS + 5) }, NOW)?.status).toBe("failed");
    expect(effectiveState({ status: "reading", lines: null, message: null, updated_at: ago(10) }, NOW)?.status).toBe("reading");
  });
  it("shortens a reason to one line", () => {
    expect(shortReason("a\n  b ".repeat(200)).length).toBeLessThanOrEqual(300);
    expect(shortReason("x\ny")).toBe("x y");
  });
});

describe("autoReadProblem (shown at the top of the Extract tab)", () => {
  it("says why the file was not read and what to do", () => {
    expect(autoReadProblem({ status: "failed", lines: null, message: "No text layer.", updated_at: ago(0) })).toEqual({ tone: "error", text: "The file could not be read: No text layer. Press Extract again. If it still fails, save the drawing again as DXF or PDF and replace the file." });
    expect(autoReadProblem({ status: "failed", lines: null, message: "Check that the sheet's text is in the file.", updated_at: ago(0) })?.text).toBe("The file could not be read: Check that the sheet's text is in the file.");
    expect(autoReadProblem({ status: "failed", lines: null, message: null, updated_at: ago(0) })?.text).toMatch(/^The file could not be read\. Press Extract again/);
    expect(autoReadProblem({ status: "skipped", lines: null, message: "X is read as the rebar drawing of Y.", updated_at: ago(0) })).toEqual({ tone: "warn", text: "X is read as the rebar drawing of Y." });
    expect(autoReadProblem({ status: "read", lines: 3, message: null, updated_at: ago(0) })).toBeNull();
    expect(autoReadProblem(null)).toBeNull();
  });
});
