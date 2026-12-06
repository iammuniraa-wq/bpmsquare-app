import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type Row } from "@/lib/marketing/testFakeDb";

// An auth account is platform-wide. A workspace admin must not be able to set the password of, rename, or face-sign-in to
// an account that another workspace owns or uses, or a platform administrator's, by linking it into their own workspace.

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const synth = (tenant: string, slug = "vani-iyer") => `emp-${slug}.${tenant}@employee.bpmsquare.local`;

let db: ReturnType<typeof fakeDb>;
let accounts: { id: string; email: string }[] = [];
const changed: { id: string; attrs: Record<string, unknown> }[] = [];
let listPages = 0;

const admin = () => ({
  from: (t: string) => db.client.from(t),
  auth: {
    admin: {
      getUserById: async (id: string) => {
        const user = accounts.find((u) => u.id === id) ?? null;
        return { data: { user }, error: user ? null : { message: "not found" } };
      },
      updateUserById: async (id: string, attrs: Record<string, unknown>) => { changed.push({ id, attrs }); return { error: null }; },
      listUsers: async ({ page, perPage }: { page: number; perPage: number }) => { listPages++; return { data: { users: accounts.slice((page - 1) * perPage, page * perPage) }, error: null }; },
      createUser: async ({ email }: { email: string }) => { const user = { id: "made", email }; accounts.push(user); return { data: { user }, error: null }; },
      generateLink: async () => ({ data: { properties: { hashed_token: "tok" } }, error: null }),
    },
  },
});

vi.mock("@/lib/supabase-server", async () => {
  const real = await vi.importActual<typeof import("@/lib/supabase-server")>("@/lib/supabase-server");
  return {
    findOrCreateUserForInvite: real.findOrCreateUserForInvite,
    requireTenantUser: async () => ({ supabase: db.client, tenantId: B, userId: "b-admin", role: "admin" }),
    createAdminSupabase: () => admin(),
    getAuthUser: async () => ({ id: "b-admin", email: "boss@b.test" }),
  };
});
vi.mock("@/lib/tenant", () => ({ tenantHasFeature: async () => true }));
vi.mock("@/lib/changeLog", async () => ({ ...(await vi.importActual<typeof import("@/lib/changeLog")>("@/lib/changeLog")), logChange: async () => {} }));
vi.mock("@/lib/wfm/server", () => ({ requireWfm: async () => ({ tenantId: B, isSupervisor: true }), getWfmConfig: async () => ({ login_mode: "code" }) }));
vi.mock("@/lib/wfm/face", () => ({ faceConfigured: () => true, searchFace: async () => ({ employeeId: "e1", confidence: 99.9 }) }));

const { credentialRefusal, syntheticTenantId } = await import("./accountOwnership");
const { findOrCreateUserForInvite } = await import("@/lib/supabase-server");
const login = await import("@/app/api/wfm/employees/[id]/login/route");
const businessUser = await import("@/app/api/business-users/[userId]/route");
const faceLogin = await import("@/app/api/auth/face-login/route");

const member = (tenant_id: string, user_id: string, over: Row = {}): Row => ({ id: `${tenant_id}-${user_id}`, tenant_id, user_id, role: "member", is_locked: false, valid_from: null, valid_to: null, employee_id: null, ...over });

/** B has linked `target` to its own employee e1. */
function seed(target: { id: string; email: string }, extra: Row[] = [], platformAdmins: Row[] = []) {
  accounts = [target];
  db = fakeDb({
    tenant_users: [member(B, target.id, { employee_id: "e1" }), ...extra],
    platform_admins: platformAdmins,
    employees: [{ id: "e1", tenant_id: B, first_name: "Vani", last_name: "Iyer", status: "active", wfm_role: "employee", valid_from: null, valid_to: null, custom_data: null }],
    tenants: [{ id: B, custom_domain: "b.example.test", features: { wfm: true }, config: { wfm: { face_login: true } } }],
  }, { copyReads: true });
}

const req = (body: unknown, method = "POST") => new Request("http://x", { method, body: JSON.stringify(body) }) as never;
const resetByEmployee = (extra: Row = {}) => login.POST(req({ password: "fixture-pass-1", ...extra }), { params: Promise.resolve({ id: "e1" }) });
const resetByPeople = (id: string) => businessUser.PATCH(req({ new_password: "fixture-pass-1" }, "PATCH"), { params: Promise.resolve({ userId: id }) });
const signInByFace = () => {
  const form = new FormData();
  form.set("frame", new File([new Uint8Array(4)], "f.jpg", { type: "image/jpeg" }));
  const request = new Request("http://b.example.test/api/auth/face-login", { method: "POST", body: form, headers: { host: "b.example.test" } });
  return faceLogin.POST(request as never);
};

beforeEach(() => { changed.length = 0; listPages = 0; vi.spyOn(console, "error").mockImplementation(() => {}); });

const taken: [string, () => void, string][] = [
  ["another workspace's User ID login", () => seed({ id: "victim", email: synth(A) }, [member(A, "victim")]), "victim"],
  ["another workspace's User ID login that A no longer lists", () => seed({ id: "victim", email: synth(A) }), "victim"],
  ["a real login also used in another workspace", () => seed({ id: "victim", email: "v@a.test" }, [member(A, "victim")]), "victim"],
  ["a platform admin with no other workspace", () => seed({ id: "pa", email: "pa@x.test" }, [], [{ id: "p", user_id: "pa", email: "pa@x.test" }]), "pa"],
  ["a platform admin known only by address", () => seed({ id: "pa", email: "pa@x.test" }, [], [{ id: "p", user_id: null, email: "PA@x.test" }]), "pa"],
];

describe("workspace B cannot take over", () => {
  it.each(taken)("%s", async (_what, arrange, id) => {
    arrange();
    expect((await resetByEmployee()).status).toBe(409);
    expect((await resetByEmployee({ convert: true })).status).toBe(409);
    expect((await resetByPeople(id)).status).toBe(409);
    expect((await signInByFace()).status).toBe(401);
    expect(changed).toEqual([]);
  });
});

describe("workspace B still manages its own people", () => {
  it("resets its own User ID login, even one that was also linked somewhere else", async () => {
    seed({ id: "mine", email: synth(B) }, [member(A, "mine")]);
    expect((await resetByEmployee()).status).toBe(200);
    expect((await resetByPeople("mine")).status).toBe(200);
    expect((await signInByFace()).status).toBe(200);
    expect(changed.map((c) => c.id)).toEqual(["mine", "mine"]);
  });

  it("converts and resets a real login that belongs only to B", async () => {
    seed({ id: "mine", email: "m@b.test" });
    expect((await resetByEmployee()).status).toBe(409);
    expect((await resetByPeople("mine")).status).toBe(200);
    expect((await resetByEmployee({ convert: true })).status).toBe(200);
  });

  it("replaces the old password when an account already sits at its User ID address", async () => {
    seed({ id: "old", email: synth(B) });
    db.tables.tenant_users = [];
    expect((await resetByEmployee()).status).toBe(201);
    expect(changed).toEqual([{ id: "old", attrs: { password: "fixture-pass-1", email_confirm: true } }]);
  });
});

describe("adding a person by e-mail", () => {
  it("refuses a User ID address, another workspace's or its own, and never creates it", async () => {
    accounts = [];
    for (const email of [synth(A), synth(B), synth(A).toUpperCase()]) {
      expect(await findOrCreateUserForInvite(admin() as never, email, { password: "fixture-pass-1" })).toHaveProperty("error");
    }
    expect(await findOrCreateUserForInvite(admin() as never, synth(A), { password: "fixture-pass-1", syntheticTenantId: B })).toHaveProperty("error");
    expect(accounts).toEqual([]);
  });

  it("finds an existing account beyond the first page, whatever the letter case", async () => {
    accounts = [...Array.from({ length: 1500 }, (_, i) => ({ id: `u${i}`, email: `u${i}@x.test` })), { id: "late", email: "late@x.test" }];
    expect(await findOrCreateUserForInvite(admin() as never, "Late@X.test", { password: "fixture-pass-1" })).toEqual({ userId: "late", isNew: false });
    expect(listPages).toBe(2);
  });
});

describe("credentialRefusal", () => {
  it("reads the workspace out of a User ID address", () => {
    expect(syntheticTenantId(synth(A))).toBe(A);
    expect(syntheticTenantId("v@a.test")).toBeNull();
  });

  it("refuses when the account cannot be read", async () => {
    seed({ id: "x", email: "x@b.test" });
    expect(await credentialRefusal(admin() as never, B, "missing")).toBe("unknown");
    db = fakeDb({}, { missingTables: ["platform_admins"] });
    expect(await credentialRefusal(admin() as never, B, "x")).toBe("unknown");
  });
});
