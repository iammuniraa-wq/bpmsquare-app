import type { Signoff, SignoffRole } from "./types";

// Who may sign which role. Pure. Roles are labels: anyone with the edit grant signs, in order; two roles need two different members
// (a workspace admin may sign any remaining role). An external role records an outside person's typed name and drawn signature.

export const nextRole = (roles: readonly SignoffRole[], signed: readonly Signoff[]): SignoffRole | null =>
  roles.find((r) => !signed.some((s) => s.role_id === r.id)) ?? null;

export function signoffProblem(args: {
  roles: readonly SignoffRole[];
  signed: readonly Signoff[];
  roleId: string | null;
  userId: string;
  admin: boolean;
  externalName: string;
  hasSignature: boolean;
}): { role: SignoffRole; asAdmin: boolean } | { error: string } {
  const role = nextRole(args.roles, args.signed);
  if (!role) return { error: "Every role has signed" };
  if (args.roleId && args.roleId !== role.id) return { error: `${role.label} signs next` };
  if (role.external) {
    if (!args.externalName.trim()) return { error: `Type the name of the ${role.label.toLowerCase()}` };
    if (!args.hasSignature) return { error: `${role.label} signs on the screen first` };
    return { role, asAdmin: false };
  }
  const again = args.signed.some((s) => !s.external && s.user_id === args.userId);
  if (again && !args.admin) return { error: "Another person signs this role: two roles need two people" };
  return { role, asAdmin: again };
}
