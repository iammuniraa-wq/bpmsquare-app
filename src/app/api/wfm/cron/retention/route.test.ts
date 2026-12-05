import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const removed: string[] = [];
const cleared: string[] = [];
const tenants = ["unreadable", "huge-period", "healthy"].map((id) => ({ id, slug: id }));
const selfies = (tenantId: string) => [
  { id: `${tenantId}-1`, selfie_path: `${tenantId}/emp/2026-01/a.jpg` },
  { id: `${tenantId}-2`, selfie_path: "someone-else/emp/2026-01/b.jpg" },
];

function table(name: string) {
  let tenantId = "";
  let ids: string[] | null = null;
  const q: Record<string, unknown> = {};
  const chain = () => q;
  Object.assign(q, {
    select: chain, not: chain, lt: chain, order: chain,
    contains: async () => ({ data: tenants, error: null }),
    eq: (column: string, value: string) => { if (column === "tenant_id") tenantId = value; return q; },
    in: (_column: string, value: string[]) => { ids = value; return q; },
    update: chain,
    upsert: async () => ({ error: null }),
    range: async () => ({ data: selfies(tenantId), error: null }),
    then: (resolve: (v: unknown) => void) => {
      if (name === "wfm_presence_events" && ids) cleared.push(...ids);
      resolve({ data: [], error: null });
    },
  });
  return q;
}

vi.mock("@/lib/supabase-server", () => ({
  createAdminSupabase: () => ({
    from: table,
    storage: { from: () => ({ remove: async (paths: string[]) => { removed.push(...paths); return { error: null }; } }) },
  }),
}));

vi.mock("@/lib/wfm/server", () => ({
  readWfmConfigStrict: async (_admin: unknown, tenantId: string) => {
    if (tenantId === "unreadable") throw new Error("could not read the workforce settings: timeout");
    return { selfie_retention_days: tenantId === "huge-period" ? 999_999_999_999 : 90 };
  },
}));

beforeEach(() => { removed.length = 0; cleared.length = 0; vi.stubEnv("CRON_SECRET", "s"); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("selfie retention", () => {
  it("skips workspaces it cannot be sure about, still purges the healthy one, and only inside its own folder", async () => {
    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://localhost/api/wfm/cron/retention", { headers: { authorization: "Bearer s" } }));
    const body = (await res.json()) as { results: { tenant: string; purged: number; errors: number }[]; failed: { id: string }[] };
    expect(removed).toEqual(["healthy/emp/2026-01/a.jpg"]);
    expect(cleared).toEqual(["healthy-1"]);
    expect(body.results).toEqual([{ tenant: "healthy", purged: 1, errors: 1 }]);
    expect(body.failed.map((f) => f.id).sort()).toEqual(["huge-period", "unreadable"]);
  });
});
