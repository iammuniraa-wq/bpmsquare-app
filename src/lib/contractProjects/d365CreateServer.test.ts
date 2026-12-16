import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProjectCtx } from "./server";
import type { ProjectRow } from "./types";

vi.mock("server-only", () => ({}));
const logChange = vi.fn(async () => {});
const recordMessage = vi.fn(async (_admin: unknown, _m: { status: string }) => {});
vi.mock("@/lib/changeLog", () => ({ logChange }));
vi.mock("@/lib/middleware/messages", () => ({ recordMessage }));
vi.mock("@/lib/middleware/ops", () => ({ flagOn: async () => true }));
vi.mock("@/lib/drawings/proposalStore", () => ({ loadProposalsOf: async () => [] }));
vi.mock("./flowServer", () => ({ loadFlowDrawings: async () => [] }));
vi.mock("@/extensions/registry", async () => {
  const { PCBS_PROJECT_CREATE } = await import("@/extensions/pcbs/erpProjectCreate");
  return { loadExtension: async () => ({ erpProjectCreateDefaults: () => PCBS_PROJECT_CREATE }) };
});
vi.mock("@/lib/connectors/d365/server", () => ({ CONNECTOR_ID: "dynamics365", clientFor: async () => { throw new Error("no network in a test"); }, loadD365: async () => ({ cfg: { product: "fo", company: "PCBS" }, creds: {} }) }));
let prefix = "ZZ-";
vi.mock("@/lib/connectors/d365/itemPush/server", () => ({ plainError: (e: Error) => e.message, readItemPushSettings: async () => ({ ok: true, prefix, resolved: {} }) }));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
const filters: string[][] = [];
function fakeAdmin(): SupabaseClient {
  return {
    from(table: string) {
      const eq: [string, unknown][] = [];
      let neq: [string, unknown] | null = null;
      let patch: Row | null = null;
      const hit = () => (tables[table] ?? []).filter((r) => eq.every(([k, x]) => r[k] === x) && (!neq || r[neq[0]] !== neq[1]));
      const run = () => { filters.push([table, ...eq.map(([k]) => k)]); const rows = hit(); if (patch) rows.forEach((r) => Object.assign(r, patch)); return { data: rows, error: null }; };
      const q: Record<string, unknown> = {
        select: () => q, limit: () => q, order: () => q,
        eq: (k: string, x: unknown) => { eq.push([k, x]); return q; },
        neq: (k: string, x: unknown) => { neq = [k, x]; return q; },
        update: (p: Row) => { patch = p; return q; },
        insert: async (r: Row) => { (tables[table] ??= []).push(r); return { error: null }; },
        maybeSingle: async () => { const r = run(); return { data: r.data[0] ?? null, error: null }; },
        then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

/** F&O as the sets behave: filters by equality, cuts nothing, numbers customers itself. */
function fakeFo(seed: Record<string, Row[]> = {}, failOn?: string) {
  const sets: Record<string, Row[]> = { CustomersV3: [], ProjectContracts: [], ProjectFundingSources: [], Projects: [], ...seed };
  const created: string[] = [];
  const state = { failOn };
  return {
    sets, created, state,
    get: async (set: string, params: Record<string, string>) => {
      const where = [...params.$filter.matchAll(/(\w+) eq '([^']*)'/g)].map((m) => [m[1], m[2]]);
      return { value: sets[set].filter((r) => where.every(([k, x]) => r[k] === x)) };
    },
    create: async (set: string, body: Row) => {
      if (state.failOn === set) throw new Error("D365 said no");
      const row = { dataAreaId: "pcbs", ...body, ...(set === "CustomersV3" ? { CustomerAccount: "C-0200" } : {}) };
      sets[set].push(row); created.push(set);
      return { row, entityId: null, status: 201 };
    },
  };
}
type Fo = ReturnType<typeof fakeFo>;

const T = "tenant-a";
const actor = { id: "u1", email: null };
const project = (): ProjectRow => ({ id: "p1", ref: "CPR-0122", name: "Sadeem Villas", account_id: "a1", erp_id: null, currency: "SAR", planned_start: "2027-01-10", status: "active", source_opportunity_id: null } as unknown as ProjectRow);
const go = async (fo: Fo, input = { project_no: "CPR-0122", contract_no: "SLD-PO-7" }, p = project()) => {
  const { createD365Project } = await import("./d365CreateServer");
  return createD365Project({ admin: fakeAdmin(), supabase: fakeAdmin(), tenantId: T, userId: "u1", role: "admin" } as unknown as ProjectCtx, p, input, actor, fo as never);
};

beforeEach(() => {
  prefix = "ZZ-"; filters.length = 0; logChange.mockClear(); recordMessage.mockClear();
  tables = { tenants: [{ id: T, slug: "x", is_demo: false }], accounts: [{ id: "a1", tenant_id: T, name: "Sadeem Real Estate" }], connector_links: [], contract_projects: [{ id: "p1", tenant_id: T, ref: "CPR-0122", erp_id: null }] };
});

describe("createD365Project", () => {
  it("makes the customer, contract, funding source and project in that order, and links it", async () => {
    const fo = fakeFo();
    const r = await go(fo);
    expect(r).toMatchObject({ ok: true, erp_id: "ZZ-CPR-0122" });
    expect(fo.created).toEqual(["CustomersV3", "ProjectContracts", "ProjectFundingSources", "Projects"]);
    expect(fo.sets.Projects[0]).toMatchObject({ ProjectID: "ZZ-CPR-0122", ProjectContractID: "ZZ-SLD-PO-7", CustomerAccount: "C-0200", ProjectStage: "InProcess", StartDate1: "2027-01-10T12:00:00Z" });
    expect(fo.sets.ProjectFundingSources[0].CustomerOrOrganization).toBe("C-0200");
    expect(tables.contract_projects[0].erp_id).toBe("ZZ-CPR-0122");
    expect(tables.connector_links).toHaveLength(0); // a ZZ- name must not come back over the account's own
    expect(logChange).toHaveBeenCalledTimes(1);
    expect(filters.filter(([t]) => t !== "tenants").every((f) => f.includes("tenant_id"))).toBe(true);
  });

  it("goes on where it stopped: nothing is made twice", async () => {
    const fo = fakeFo({}, "Projects");
    const first = await go(fo);
    expect(first).toMatchObject({ ok: false, status: 502 });
    expect(tables.contract_projects[0].erp_id).toBeNull();
    expect(recordMessage.mock.calls[0][1].status).toBe("failed");
    fo.state.failOn = undefined;
    expect((await go(fo)).ok).toBe(true);
    expect(fo.created).toEqual(["CustomersV3", "ProjectContracts", "ProjectFundingSources", "Projects"]);
  });

  it("uses the customer the account is linked to, and links a new one only under its real name", async () => {
    tables.connector_links = [{ tenant_id: T, connector_id: "dynamics365", entity: "customers", object_id: "a1", external_id: "pcbs|C-0166", external_key: "C-0166" }];
    const fo = fakeFo({ CustomersV3: [{ dataAreaId: "pcbs", CustomerAccount: "C-0166" }] });
    expect((await go(fo)).ok).toBe(true);
    expect(fo.created).not.toContain("CustomersV3");
    tables.connector_links = []; tables.contract_projects[0].erp_id = null; prefix = "";
    expect((await go(fakeFo())).ok).toBe(true);
    expect(tables.connector_links[0]).toMatchObject({ tenant_id: T, external_id: "pcbs|C-0200", object_id: "a1" });
  });

  it("refuses another customer's contract and a project number that is taken", async () => {
    const contract = { ProjectContracts: [{ dataAreaId: "pcbs", ProjectContractID: "ZZ-SLD-PO-7" }], ProjectFundingSources: [{ dataAreaId: "pcbs", ProjectContractID: "ZZ-SLD-PO-7", CustomerOrOrganization: "C-0001" }] };
    const a = await go(fakeFo(contract));
    expect(a.ok === false && a.error).toMatch(/another customer/);
    const b = await go(fakeFo({ Projects: [{ dataAreaId: "pcbs", ProjectID: "ZZ-CPR-0122", ProjectContractID: "X", CustomerAccount: "C-0001" }] }));
    expect(b.ok === false && b.error).toMatch(/already has a project/);
  });

  it("sends nothing for a demo workspace, a linked project or a project without an account", async () => {
    const fo = fakeFo();
    expect((await go(fo, undefined, { ...project(), erp_id: "P26/1" })).ok).toBe(false);
    expect((await go(fo, undefined, { ...project(), account_id: null })).ok).toBe(false);
    tables.tenants[0].is_demo = true;
    expect((await go(fo)).ok).toBe(false);
    expect(fo.created).toEqual([]);
  });
});
