import { describe, expect, it } from "vitest";
import { classifyElements, emptyCounts, ordersByItem, pickStatus, statusIdOf } from "./elementStatus";

describe("statusIdOf", () => {
  it("maps the F&O words, however they are spelled", () => {
    expect(statusIdOf("Created")).toBe("created");
    expect(statusIdOf("Estimated")).toBe("estimated");
    expect(statusIdOf("Scheduled")).toBe("scheduled");
    expect(statusIdOf("Released")).toBe("released");
    expect(statusIdOf("StartedUp")).toBe("started");
    expect(statusIdOf("Started")).toBe("started");
    expect(statusIdOf("ReportedFinished")).toBe("finished");
    expect(statusIdOf("Reported as finished")).toBe("finished");
    expect(statusIdOf("Ended")).toBe("ended");
    expect(statusIdOf("  ENDED ")).toBe("ended");
  });
  it("keeps an unknown word apart", () => {
    expect(statusIdOf("Cancelled")).toBe("other");
    expect(statusIdOf(null)).toBe("other");
  });
});

describe("pickStatus", () => {
  it("is none without an order", () => expect(pickStatus([])).toBe("none"));
  it("is the one status of a single order", () => expect(pickStatus(["Released"])).toBe("released"));
  it("is the step furthest back among the open orders", () => expect(pickStatus(["StartedUp", "Scheduled", "Ended"])).toBe("scheduled"));
  it("is ended only when every order is", () => {
    expect(pickStatus(["Ended", "Ended"])).toBe("ended");
    expect(pickStatus(["Ended", "Created"])).toBe("created");
  });
  it("is other when only unknown words are open", () => expect(pickStatus(["Weird", "Ended"])).toBe("other"));
});

describe("classifyElements", () => {
  const orders = ordersByItem([
    { item_ref: "ZZ-V2C-IPL-1001", status: "Released" },
    { item_ref: " zz-v2c-ipl-1002 ", status: "Ended" },
    { item_ref: "ZZ-V2C-IPL-1002", status: "StartedUp" },
    { item_ref: null, status: "Created" },
  ]);
  const keysOf = (c: string) => [`ZZ-${c}`, c];
  it("matches the pushed item number, ignoring case, and counts every element once", () => {
    const els = [{ id: "a", element_code: "V2C-IPL-1001" }, { id: "b", element_code: "v2c-ipl-1002" }, { id: "c", element_code: "V2C-IPL-1003" }, { id: "d", element_code: null }];
    const out = classifyElements(els, orders, keysOf);
    expect(out.byId).toEqual({ a: "released", b: "started", c: "none", d: "none" });
    expect(out.counts).toEqual({ ...emptyCounts(), released: 1, started: 1, none: 2 });
  });
  it("falls back to the plain code when the prefixed number has no order", () => {
    const out = classifyElements([{ id: "x", element_code: "PLAIN" }], ordersByItem([{ item_ref: "PLAIN", status: "Created" }]), keysOf);
    expect(out.byId.x).toBe("created");
  });
});
