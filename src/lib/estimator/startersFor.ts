import "server-only";
import { getExtension } from "@/extensions/registry";
import { getTenant } from "@/lib/tenant";
import { STARTER_TEMPLATES } from "./starterTemplates";
import type { StarterTemplate } from "./starterTemplates";

/** The starters this workspace can install: the product's own, then the ones its tenant extension adds (a trade's own method, as data). */
export async function startersForTenant(): Promise<readonly StarterTemplate[]> {
  const tenant = await getTenant();
  const ext = await getExtension(tenant?.slug);
  const extra = ext.estimateStarters?.() ?? [];
  const names = new Set(STARTER_TEMPLATES.map((s) => s.name.toLowerCase()));
  return [...STARTER_TEMPLATES, ...extra.filter((s) => !names.has(s.name.toLowerCase()))];
}
