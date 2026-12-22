import { describe, expect, it } from "vitest";
import { parseTemplateDef, slugId } from "./template";

const item = (over: object) => ({ sections: [{ id: "s", title: "S", items: [{ id: "a", label: "A", kind: "ok", ...over }] }], signoffs: [] });
const err = (raw: unknown) => { const r = parseTemplateDef(raw); return r.ok ? null : r.error; };

describe("parseTemplateDef", () => {
  it("accepts a plain definition and drops unknown keys", () => {
    const r = parseTemplateDef(item({ junk: 1 }));
    expect(r.ok && r.value.sections[0].items[0]).toEqual({ id: "a", label: "A", kind: "ok" });
  });
  it("refuses empty, oversized and clashing definitions", () => {
    expect(err({ sections: [] })).not.toBeNull();
    expect(err({ sections: [{ id: "s", title: "S", items: [] }] })).not.toBeNull();
    expect(err({ sections: [{ id: "s", title: "S", items: [{ id: "a", label: "A", kind: "ok" }, { id: "a", label: "B", kind: "ok" }] }] })).toBe("Two items share an id");
    expect(err({ ...item({}), signoffs: Array.from({ length: 7 }, (_, i) => ({ id: `r${i}`, label: "R" })) })).not.toBeNull();
  });
  it("checks a measured bound and its reference", () => {
    expect(err(item({ kind: "measure" }))).not.toBeNull();
    expect(err(item({ kind: "measure", bound: { mode: "range", min: 5, max: 1 } }))).not.toBeNull();
    expect(err(item({ kind: "measure", bound: { mode: "nominal", nominal: 1, tol: -1 } }))).not.toBeNull();
    expect(err(item({ kind: "measure", bound: { mode: "nominal", nominalFrom: "nope", tol: 1 } }))).toMatch(/compared with/);
  });
  it("needs 2 to 12 choices", () => {
    expect(err(item({ kind: "choice", options: ["x"] }))).not.toBeNull();
  });
  it("makes unique ids from labels", () => {
    expect(slugId("Mould width", new Set(["mould_width"]))).toBe("mould_width_2");
  });
});
