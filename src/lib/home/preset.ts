// Which home screen a workspace gets. A preset is data on the workspace (tenants.config.home.preset, set by a platform admin), never a tenant name
// in code. The drawing-to-site desk needs the three modules it reads; if any is off the classic dashboard stays.

import type { TenantConfig, TenantFeatures } from "@/lib/constants";

export const HOME_PRESETS = ["drawing_to_site"] as const;
export type HomePreset = (typeof HOME_PRESETS)[number];

export const HOME_CLASSIC_PARAM = "home";

export function resolveHomePreset(config: Pick<TenantConfig, "home"> | null | undefined, features: Partial<TenantFeatures> | null | undefined): HomePreset | null {
  const p = config?.home?.preset;
  if (!p || !(HOME_PRESETS as readonly string[]).includes(p)) return null;
  if (p === "drawing_to_site") {
    const f = features ?? {};
    if (f.contract_projects !== true || f.drawing_register !== true || f.erp_insights !== true) return null;
  }
  return p;
}

/** `?home=preview` lets an admin see the desk before the preset is switched on for everyone (same module checks as the preset). */
export const wantsPreviewHome = (v: string | string[] | undefined, role: string | null | undefined, features: Partial<TenantFeatures> | null | undefined): boolean =>
  role === "admin" && (Array.isArray(v) ? v[0] : v) === "preview" && resolveHomePreset({ home: { preset: "drawing_to_site" } }, features) === "drawing_to_site";

/** `?home=classic` shows the classic dashboard once, from the link on the desk. */
export const wantsClassicHome = (v: string | string[] | undefined): boolean => (Array.isArray(v) ? v[0] : v) === "classic";
