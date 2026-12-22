import { describe, expect, it } from "vitest";
import { nextRole, signoffProblem } from "./signoff";
import type { Signoff, SignoffRole } from "./types";

const roles: SignoffRole[] = [{ id: "a", label: "Supervisor" }, { id: "b", label: "Engineer" }, { id: "c", label: "Consultant", external: true }];
const signed = (role_id: string, user_id: string, external = false): Signoff => ({ role_id, label: role_id, external, user_id, name: "x", at: "now", file_id: null });
const ask = (over: Partial<Parameters<typeof signoffProblem>[0]>) => signoffProblem({ roles, signed: [], roleId: null, userId: "u1", admin: false, externalName: "", hasSignature: false, ...over });

describe("sign-off", () => {
  it("goes in order", () => {
    expect(nextRole(roles, [signed("a", "u1")])?.id).toBe("b");
    expect(ask({ roleId: "b" })).toEqual({ error: "Supervisor signs next" });
  });
  it("needs two people for two roles, admins excepted", () => {
    expect(ask({ signed: [signed("a", "u1")] })).toHaveProperty("error");
    expect(ask({ signed: [signed("a", "u1")], admin: true })).toMatchObject({ asAdmin: true });
    expect(ask({ signed: [signed("a", "u2")] })).toMatchObject({ role: { id: "b" }, asAdmin: false });
  });
  it("an outside person needs a name and a signature, and the member recording it may have signed already", () => {
    const before = [signed("a", "u2"), signed("b", "u1")];
    expect(ask({ signed: before })).toHaveProperty("error");
    expect(ask({ signed: before, externalName: "N" })).toHaveProperty("error");
    expect(ask({ signed: before, externalName: "N", hasSignature: true })).toMatchObject({ role: { id: "c" } });
  });
});
