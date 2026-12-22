import { QUALITY_STAGES, type ChainStep, type QualitySettings, type RfiCode } from "./types";

// tenants.config.quality over the module's starting values, read defensively.

export const DEFAULT_QUALITY_SETTINGS: QualitySettings = {
  stages: [...QUALITY_STAGES],
  holdOnFailedTest: true,
  ncrChain: [{ label: "Department manager" }, { label: "QA/QC manager" }],
  rfiCodes: [
    { code: "A", label: "Approved", accepts: true },
    { code: "B", label: "Approved with comments", accepts: true },
    { code: "C", label: "Resubmit", accepts: false },
  ],
  departments: ["Production", "Quality control", "Design", "Stores", "Logistics", "Site"],
  causes: ["Workmanship", "Material", "Drawing or design", "Method", "Equipment", "Handling or transport"],
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

export const cleanList = (raw: unknown): string[] | null =>
  Array.isArray(raw) && raw.length <= 30 ? [...new Set(raw.map((x) => text(x, 80)).filter(Boolean))] : null;

export function cleanChain(raw: unknown): ChainStep[] | null {
  if (!Array.isArray(raw) || raw.length > 6) return null;
  const out: ChainStep[] = [];
  for (const r of raw) {
    const label = isObj(r) ? text(r.label, 80) : "";
    if (!label) return null;
    const ids = isObj(r) && Array.isArray(r.user_ids) ? [...new Set(r.user_ids.filter((x): x is string => typeof x === "string" && !!x))].slice(0, 20) : [];
    out.push(ids.length ? { label, user_ids: ids } : { label });
  }
  return out;
}

export function cleanCodes(raw: unknown): RfiCode[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 6) return null;
  const out: RfiCode[] = [];
  for (const r of raw) {
    const code = isObj(r) ? text(r.code, 8) : "";
    const label = isObj(r) ? text(r.label, 80) : "";
    if (!code || !label || out.some((c) => c.code === code)) return null;
    out.push({ code, label, accepts: (r as Record<string, unknown>).accepts === true });
  }
  return out;
}

export function resolveQualitySettings(raw: unknown): QualitySettings {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_QUALITY_SETTINGS;
  const stages = Array.isArray(r.stages) ? QUALITY_STAGES.filter((s) => s === "other" || (r.stages as unknown[]).includes(s)) : d.stages;
  return {
    stages: [...stages],
    holdOnFailedTest: typeof r.holdOnFailedTest === "boolean" ? r.holdOnFailedTest : d.holdOnFailedTest,
    ncrChain: cleanChain(r.ncrChain) ?? d.ncrChain,
    rfiCodes: cleanCodes(r.rfiCodes) ?? d.rfiCodes,
    departments: cleanList(r.departments) ?? d.departments,
    causes: cleanList(r.causes) ?? d.causes,
  };
}
