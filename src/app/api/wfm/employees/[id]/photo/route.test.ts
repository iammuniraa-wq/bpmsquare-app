import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const state = vi.hoisted(() => ({
  ctx: { tenantId: "", userId: "u1", role: "member", isSupervisor: false, employee: null as { id: string } | null, supabase: {} },
  scope: { unrestricted: false, employeeIds: [] as string[], siteIds: [] as string[], selfEmployeeId: null as string | null },
  stored: [] as string[],
  removed: [] as string[],
}));

const EMPLOYEES = [
  { id: "e1", tenant_id: A, first_name: "Own", last_name: "One" },
  { id: "e2", tenant_id: A, first_name: "Col", last_name: "League" },
  { id: "eB", tenant_id: B, first_name: "Other", last_name: "Tenant" },
];

vi.mock("@/lib/supabase-server", () => ({
  createAdminSupabase: () => ({
    from: () => {
      const f: Record<string, unknown> = {};
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (k: string, v: unknown) => { f[k] = v; return b; },
        maybeSingle: async () => ({ data: EMPLOYEES.find((e) => e.id === f.id && e.tenant_id === f.tenant_id) ?? null }),
      };
      return b;
    },
  }),
}));
vi.mock("@/lib/wfm/server", () => ({ requireWfm: async () => state.ctx }));
vi.mock("@/lib/wfm/scope", () => ({ resolveWfmScope: async () => state.scope }));
vi.mock("@/lib/changeLog", () => ({ logChange: async () => {} }));
vi.mock("@/lib/wfm/profilePhoto", async () => {
  const real = await vi.importActual<typeof import("@/lib/wfm/profilePhoto")>("@/lib/wfm/profilePhoto");
  return {
    ...real,
    readProfilePhoto: async (_a: unknown, _t: string, id: string) => Buffer.from(`img-${id}`),
    storeProfilePhoto: async (_a: unknown, _t: string, id: string) => { state.stored.push(id); return { photo_v: 1 }; },
    removeProfilePhoto: async (_a: unknown, _t: string, id: string) => { state.removed.push(id); return true; },
  };
});

const route = await import("./route");
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (id: string) => route.GET(new NextRequest(`https://x.test/api/wfm/employees/${id}/photo?size=thumb`), p(id));
const post = (id: string) => {
  const fd = new FormData();
  fd.set("file", new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0x00])], { type: "image/jpeg" }), "a.jpg");
  return route.POST(new NextRequest(`https://x.test/api/wfm/employees/${id}/photo`, { method: "POST", body: fd }), p(id));
};
const del = (id: string) => route.DELETE(new NextRequest(`https://x.test/api/wfm/employees/${id}/photo`, { method: "DELETE" }), p(id));

beforeEach(() => {
  state.ctx = { tenantId: A, userId: "u1", role: "member", isSupervisor: false, employee: { id: "e1" }, supabase: {} };
  state.scope = { unrestricted: false, employeeIds: [], siteIds: [], selfEmployeeId: "e1" };
  state.stored = [];
  state.removed = [];
});

describe("profile photo route", () => {
  it("an employee changes and sees their own, without approval", async () => {
    expect((await post("e1")).status).toBe(200);
    expect((await get("e1")).status).toBe(200);
    expect((await get("e1")).headers.get("content-type")).toBe("image/webp");
    expect((await del("e1")).status).toBe(200);
    expect([state.stored, state.removed]).toEqual([["e1"], ["e1"]]);
  });

  it("an employee can neither see nor change a colleague's", async () => {
    expect((await get("e2")).status).toBe(404);
    expect((await post("e2")).status).toBe(404);
    expect((await del("e2")).status).toBe(404);
    expect([state.stored, state.removed]).toEqual([[], []]);
  });

  it("a supervisor reaches only their people", async () => {
    state.ctx = { ...state.ctx, isSupervisor: true, employee: { id: "sup" } };
    state.scope = { unrestricted: false, employeeIds: ["e1"], siteIds: [], selfEmployeeId: "sup" };
    expect((await post("e1")).status).toBe(200);
    expect((await post("e2")).status).toBe(404);
  });

  it("another workspace's employee id is not found, even for an admin", async () => {
    state.ctx = { ...state.ctx, role: "admin", isSupervisor: true, employee: null };
    expect((await get("eB")).status).toBe(404);
    expect((await post("eB")).status).toBe(404);
    expect((await get("e2")).status).toBe(200);
  });
});
