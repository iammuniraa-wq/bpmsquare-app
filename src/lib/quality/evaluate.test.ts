import { describe, expect, it } from "vitest";
import { evaluateCheck, photoKey, resolveBound } from "./evaluate";
import { PRECAST_STARTER } from "./starter";
import type { CheckResult, TemplateDef } from "./types";

const def: TemplateDef = {
  sections: [
    { id: "a", title: "A", items: [
      { id: "mould", label: "Mould", kind: "ok", per: "subject" },
      { id: "nom", label: "Required", kind: "number" },
      { id: "width", label: "Width", kind: "measure", bound: { mode: "nominal", nominalFrom: "nom", tol: 5, tolKind: "abs" } },
      { id: "note", label: "Note", kind: "text" },
      { id: "pic", label: "Picture", kind: "photo", required: true },
    ] },
    { id: "rows", title: "Rows", repeat: { label: "Row", min: 1, max: 5, start: 1 }, items: [
      { id: "rnom", label: "Row required", kind: "number" },
      { id: "rval", label: "Row value", kind: "measure", bound: { mode: "nominal", nominalFrom: "rnom", tol: 10, tolKind: "pct" } },
    ] },
  ],
  signoffs: [],
};
const photos = new Set([photoKey("pic")]);
const good = (): CheckResult => ({ check: { nom: { v: 100 }, width: { v: 100 } }, subjects: { s1: { mould: { v: "ok" } }, s2: { mould: { v: "na" } } }, rows: { rows: [{ rnom: { v: 100 }, rval: { v: 100 } }] } });
const run = (r: CheckResult, p = photos, comment: string | null = null) => evaluateCheck(def, r, ["s1", "s2"], p, comment);

describe("evaluateCheck", () => {
  it("passes a complete, good check; a comment or note makes it pass with comments", () => {
    expect(run(good())).toMatchObject({ complete: true, outcome: "pass", perSubject: { s1: "pass", s2: "pass" } });
    expect(run(good(), photos, "watch the edge").outcome).toBe("pass_comments");
    const r = good();
    r.subjects!.s1.mould = { v: "ok", note: "scratch" };
    expect(run(r).outcome).toBe("pass_comments");
  });

  it("reports what is missing: an answer, a required photo, a value whose nominal is not there", () => {
    const r = good();
    delete r.subjects!.s2;
    expect(run(r).missing).toEqual([{ itemId: "mould", label: "Mould", subjectId: "s2", row: undefined }]);
    expect(run(good(), new Set()).complete).toBe(false);
    const n = good();
    delete n.check!.nom;
    expect(run(n).missing.map((m) => m.itemId)).toEqual(["width"]);
  });

  it("Not OK without a note or photo is missing, not failed; with one it fails only that piece", () => {
    const r = good();
    r.subjects!.s1.mould = { v: "nok" };
    expect(run(r)).toMatchObject({ complete: false, failures: [] });
    r.subjects!.s1.mould = { v: "nok", note: "bent" };
    expect(run(r)).toMatchObject({ complete: true, outcome: "fail", perSubject: { s1: "fail", s2: "pass" } });
    r.subjects!.s1.mould = { v: "nok" };
    expect(run(r, new Set([...photos, photoKey("mould", "s1")])).complete).toBe(true);
  });

  it("a check-level or row failure fails every piece; tolerance edges are inside", () => {
    const r = good();
    r.check!.width = { v: 105 };
    expect(run(r).outcome).toBe("pass");
    r.check!.width = { v: 105.1 };
    expect(run(r).perSubject).toEqual({ s1: "fail", s2: "fail" });
    const row = good();
    row.rows!.rows = [{ rnom: { v: 100 }, rval: { v: 110 } }];
    expect(run(row).outcome).toBe("pass");
    row.rows!.rows = [{ rnom: { v: 100 }, rval: { v: 89.9 } }];
    expect(run(row).failures[0]).toMatchObject({ itemId: "rval", row: 0 });
  });

  it("ignores an empty row and needs the fewest rows", () => {
    const r = good();
    r.rows!.rows.push({});
    expect(run(r).complete).toBe(true);
    r.rows!.rows = [{}];
    expect(run(r).complete).toBe(false);
  });

  it("a nominal from the same row beats a check-level value of the same id", () => {
    const d: TemplateDef = { signoffs: [], sections: [
      { id: "h", title: "H", items: [{ id: "n", label: "N", kind: "number" }] },
      { id: "t", title: "T", repeat: { label: "R", min: 1, max: 2, start: 1 }, items: [
        { id: "n", label: "N", kind: "number" },
        { id: "v", label: "V", kind: "measure", bound: { mode: "nominal", nominalFrom: "n", tol: 1, tolKind: "abs" } },
      ] },
    ] };
    expect(evaluateCheck(d, { check: { n: { v: 10 } }, rows: { t: [{ n: { v: 50 }, v: { v: 50 } }] } }, [], new Set(), null).failures).toEqual([]);
  });

  it("the stressing sheet: one wire at 116 fails ±15 %, all wires at 106 pass singly but fail the ±5 % mean", () => {
    const beam = PRECAST_STARTER.templates.find((t) => t.key === "beam_stressing")!.definition;
    const wires = beam.sections.find((s) => s.id === "wires")!;
    const only: TemplateDef = { signoffs: [], sections: [beam.sections.find((s) => s.id === "force")!, wires] };
    const sheet = (values: number[]) => evaluateCheck(only, { check: { required_elongation: { v: 100 } }, rows: { wires: values.map((v) => ({ final_elongation: { v } })) } }, [], new Set(), null);
    expect(sheet(Array(25).fill(100)).outcome).toBe("pass");
    const one = sheet([116, ...Array(24).fill(100)]);
    expect(one.failures).toHaveLength(1);
    expect(one.failures[0]).toMatchObject({ itemId: "final_elongation", row: 0 });
    const mean = sheet(Array(25).fill(106));
    expect(mean.failures).toHaveLength(1);
    expect(mean.failures[0].why).toBe("+6.0 %, allowed ± 5 %");
  });

  it("resolves a range taken from another item only once that item is entered", () => {
    const b = { mode: "range" as const, minFrom: "x" };
    expect(resolveBound(b, () => null)).toBeNull();
    expect(resolveBound(b, () => 30)).toEqual({ min: 30, max: null });
  });
});
