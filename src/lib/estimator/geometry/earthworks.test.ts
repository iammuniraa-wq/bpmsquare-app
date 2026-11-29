import { describe, expect, it } from "vitest";
import { earthFigures, isEarthworks, layoutEarthworks, pitFor, soilKindOf } from "./earthworks";
import { pictureFor } from "@/components/estimator/workspace/picture";
import { EXCAVATION_STARTER } from "../starterTemplatesCivil";

const base = { exc_m3: 500, soil_type: "sand", backfill_m3: 350, import_fill_m3: 0, dump_km: 15 };
const lay = (over: Record<string, unknown> = {}, swell: number | undefined = 1.25) => layoutEarthworks({ values: { ...base, ...over }, swell });
const sig = (m: ReturnType<typeof lay>) => JSON.stringify([m.pieces, m.labels, m.site]);
const pitVolume = (v: number, soil: "sand" | "clay" | "rock") => { const p = pitFor(v, soil); return p.tiers.reduce((s, t) => s + t.l * t.w * p.h, 0); };

describe("earthworks picture", () => {
  it("is recognised by input keys only", () => {
    expect(isEarthworks(["exc_m3", "soil_type"])).toBe(true);
    expect(isEarthworks(["exc_m3"])).toBe(false);
    expect(isEarthworks(["length_m", "soil_type", "backfill_m3"])).toBe(false);
  });

  it("reads the soil from the option key or its number", () => {
    expect(soilKindOf("rock")).toBe("rock");
    expect(soilKindOf("clay")).toBe("clay");
    expect(soilKindOf("x1", 2.5)).toBe("rock");
    expect(soilKindOf("x1", 1.4)).toBe("clay");
    expect(soilKindOf(undefined)).toBe("sand");
  });

  it("every input changes the picture", () => {
    const a = sig(lay());
    for (const over of [{ exc_m3: 800 }, { soil_type: "clay" }, { soil_type: "rock" }, { backfill_m3: 100 }, { import_fill_m3: 50 }, { dump_km: 60 }]) {
      expect(sig(lay(over)), JSON.stringify(over)).not.toBe(a);
    }
  });

  it("the pit holds exactly the excavated volume, for every soil and size", () => {
    for (const soil of ["sand", "clay", "rock"] as const) for (const v of [0.1, 5, 500, 62400, 500000, 1_000_000]) {
      expect(pitVolume(v, soil) / v).toBeCloseTo(1, 4);
    }
  });

  it("grows with the volume", () => {
    let last = 0;
    for (const v of [0.1, 10, 500, 5000, 62400, 500000, 1_000_000]) {
      const m = lay({ exc_m3: v, backfill_m3: 0 });
      const area = m.site!.hole[0] * m.site!.hole[1];
      expect(area).toBeGreaterThan(last);
      last = area;
    }
  });

  it("stays sane at the extremes", () => {
    for (const v of [0.1, 1_000_000]) {
      const m = lay({ exc_m3: v, backfill_m3: v, import_fill_m3: v, dump_km: 500 });
      expect(m.pieces.length).toBeGreaterThan(3);
      expect(m.pieces.length).toBeLessThan(60);
      for (const p of m.pieces) for (const n of [...p.pos, p.dims.w, p.dims.h, p.dims.t]) expect(Number.isFinite(n)).toBe(true);
      expect(m.w).toBeLessThan(5000);
    }
  });

  it("backfill rises to exactly its volume and never above the pit", () => {
    const vol = (m: ReturnType<typeof lay>) => m.pieces.filter((p) => p.code === "BF").reduce((s, p) => s + p.dims.w * p.dims.h * p.dims.t, 0);
    expect(lay({ backfill_m3: 0 }).pieces.some((p) => p.code === "BF")).toBe(false);
    expect(vol(lay({ backfill_m3: 100 })) / 100).toBeCloseTo(1, 1);
    expect(vol(lay({ backfill_m3: 400 }))).toBeGreaterThan(vol(lay({ backfill_m3: 100 })));
    expect(vol(lay({ backfill_m3: 9999 }))).toBeLessThanOrEqual(500.01);
  });

  it("labels carry the figures of the inputs and the tip rule", () => {
    expect(earthFigures(base, 1.25).surplus).toBeCloseTo(187.5);
    const texts = lay().labels!.map((l) => l.text);
    expect(texts).toContain("Excavate 500 m³ · sand");
    expect(texts).toContain("Put back 350 m³");
    expect(texts).toContain("To tip 188 m³ loose");
    expect(texts).toContain("Tip 15 km");
    expect(lay({ backfill_m3: 500 }).pieces.some((p) => p.code === "SP")).toBe(false);
    expect(layoutEarthworks({ values: base }).labels!.map((l) => l.text)).toContain("To tip 150 m³");
  });

  it("rock shows a breaker", () => {
    expect(lay({ soil_type: "rock" }).pieces.some((p) => p.item === "site_breaker")).toBe(true);
    expect(lay().pieces.some((p) => p.item === "site_breaker")).toBe(false);
  });

  it("no volume gives no pieces, and the page falls back to the usual picture", () => {
    expect(layoutEarthworks({ values: {} }).pieces).toHaveLength(0);
    const t = { geometry: null, inputs: EXCAVATION_STARTER.inputs, visual: null, rates: EXCAVATION_STARTER.rates };
    expect(pictureFor(t as never, null, base, []).model?.geometry).toBe("earthworks");
    expect(pictureFor(t as never, null, { soil_type: "sand" }, []).model?.geometry ?? "generic").not.toBe("earthworks");
    const other = { geometry: null, inputs: [{ key: "vol_m3", label: "Volume", type: "number", unit: "m³" }], visual: null };
    expect(pictureFor(other as never, null, { vol_m3: 40 }, []).model?.geometry).toBe("generic");
  });
});
