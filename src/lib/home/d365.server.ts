import "server-only";
import { unstable_cache } from "next/cache";
import type { TenantFeatures } from "@/lib/constants";
import { createAdminSupabase, getAuthUser } from "@/lib/supabase-server";
import { getUserRole } from "@/lib/tenant";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { loadEiInput } from "@/lib/erpInsights/dashboard";
import { readbackTag } from "@/lib/erpInsights/readback";
import { pickProject } from "./dts";
import { buildD365Page, isStale, type D365Bundle, type D365Page } from "./d365";

// The D365 reporting home's data: one pass over the read-back rows of this workspace, cut into the all-projects view and one view per project
// (so the picker is instant in the browser), cached five minutes under a tenant-scoped key. The person-specific parts (may they see it, the
// stale chip, may they open production orders) are decided outside the cache. Never ships a raw row to the browser.

const CACHE_SECONDS = 300;

const cachedFor = (tenantId: string, today: string) => unstable_cache(
  async (): Promise<D365Page> => buildD365Page(await loadEiInput(createAdminSupabase(), tenantId, new Date())),
  ["d365-home", tenantId, today], { revalidate: CACHE_SECONDS, tags: [readbackTag(tenantId)] },
);

export async function loadD365Home(args: { tenantId: string; features: Partial<TenantFeatures>; isDemo: boolean; projectParam: string | string[] | undefined; now?: Date }): Promise<D365Bundle | null> {
  const { tenantId, features } = args;
  if (features.erp_insights !== true || features.contract_projects !== true) return null;
  const now = args.now ?? new Date();
  const user = await getAuthUser();
  const role = await getUserRole();
  if (!user || !role) return null;
  const perms = await resolvePermissions(createAdminSupabase(), tenantId, user.id, role);
  if (!canViewWorkcenter(perms, "contract_projects")) return null;
  const page = await cachedFor(tenantId, now.toISOString().slice(0, 10))();
  const base = { ...page.base, sample: args.isDemo };
  return {
    ...page, base, initial: pickProject(args.projectParam, base.projects), stale: isStale(base.asOf, now),
    ask: features.ai_reports === true,
    canProduction: features.production_visualize === true && canViewWorkcenter(perms, "production_visualize"),
  };
}
