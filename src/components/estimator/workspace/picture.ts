// What picture an estimate gets (docs/design/estimator-visual-for-every-estimate.md): the bespoke model of its geometry module when the
// template has one, else the massing built from its inputs, else none. Pure, so the choice is tested without a browser.

import { getGeometry, hasPlantWorks, isEarthworks, layoutEarthworks, layoutGeneric, plantWorks, soilKindOf, withGenericRefs } from "@/lib/estimator/geometry";
import type { GeometryModel } from "@/lib/estimator/geometry";
import { inferVolumeKey, resolveVisualMapping } from "@/lib/estimator/visual";
import { previewKindFor } from "./layoutKind";
import type { PreviewKind } from "./layoutKind";
import type { WorkspaceLine, WorkspaceTemplate } from "./types";

export type Picture = { kind: PreviewKind; model: GeometryModel | null; lines: WorkspaceLine[] };

const NONE: Picture = { kind: "none", model: null, lines: [] };

export function pictureFor(
  t: (Pick<WorkspaceTemplate, "geometry" | "inputs" | "visual"> & Partial<Pick<WorkspaceTemplate, "rates">>) | null,
  bespoke: GeometryModel | null,
  params: Readonly<Record<string, unknown>>,
  lines: readonly WorkspaceLine[],
  /** What the estimate is for, in words (its name): a site with several parts opens on the part the words clearly name. */
  hint?: string
): Picture {
  if (!t) return NONE;
  if (t.geometry && getGeometry(t.geometry)) {
    return bespoke ? { kind: previewKindFor(t.geometry), model: bespoke, lines: [...lines] } : NONE;
  }
  if (t.visual?.picture === "none") return NONE;
  // An earthworks job (known by its input keys, never by who owns the template) gets the live site; anything missing falls through.
  const keys = t.inputs.map((i) => i.key);
  if (isEarthworks(keys)) {
    const roll = t.rates?.find((r) => r.key === "hdpe_roll_w_m")?.value;
    const soilInput = t.inputs.find((i) => i.key === "soil_type");
    const chosen = soilInput?.options?.find((o) => o.key === params.soil_type);
    const site = layoutEarthworks({
      values: params, soil: soilKindOf(chosen?.key ?? params.soil_type, chosen?.value),
      swell: t.rates?.find((r) => r.key === "spoil_swell")?.value, lineCodes: lines.map((l) => l.code).filter((c): c is string => !!c),
      hint,
      ...(hasPlantWorks(keys) ? { extras: (v: Readonly<Record<string, unknown>>, soil: number) => plantWorks(v, { rollWidthM: roll, soil }) } : {}),
    });
    if (site.pieces.length > 0) return { kind: previewKindFor(null, true), model: site, lines: [...lines] };
  }
  const model = layoutGeneric({ values: params, mapping: resolveVisualMapping(t.visual, t.inputs), volumeKey: inferVolumeKey(t.inputs), lines });
  if (model.pieces.length === 0) return NONE;
  return { kind: previewKindFor(null, true), model, lines: withGenericRefs(model, lines) };
}
