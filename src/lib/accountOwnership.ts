import type { SupabaseClient } from "@supabase/supabase-js";
import { EMPLOYEE_LOGIN_DOMAIN } from "./wfm/employeeLogin";

// May ONE workspace control an auth account's credential (set its password, change its address, or open a session for it
// by something that workspace enrolled, such as a face)? An auth account is platform-wide: a workspace admin can link any
// address into their own workspace, so being a member there is not by itself a reason to hand them the account.
//
//   - A platform administrator's account: never.
//   - A User ID login (synthetic address): only the workspace written into the address, however it was linked elsewhere.
//   - A real e-mail account: only while this is the sole workspace it belongs to.
//
// Every lookup that fails refuses.

export type CredentialRefusal = "platform_admin" | "other_workspace" | "unknown";

/** The workspace a User ID address belongs to, or null for a real e-mail address. */
export function syntheticTenantId(email: string | null | undefined): string | null {
  const lower = (email ?? "").trim().toLowerCase();
  const suffix = `@${EMPLOYEE_LOGIN_DOMAIN}`;
  if (!lower.endsWith(suffix)) return null;
  const local = lower.slice(0, -suffix.length);
  // The slug before the tenant id never contains a dot (employeeCodeSlug), so the last dot separates them.
  const dot = local.lastIndexOf(".");
  return dot < 0 ? "" : local.slice(dot + 1);
}

export async function credentialRefusal(admin: SupabaseClient, tenantId: string, userId: string): Promise<CredentialRefusal | null> {
  const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(userId);
  if (userErr || !userRes?.user) return "unknown";
  const email = (userRes.user.email ?? "").toLowerCase();

  // Matched by id and by address: isPlatformAdmin() accepts either.
  const { data: admins, error: paErr } = await admin.from("platform_admins").select("user_id, email");
  if (paErr) return "unknown";
  const isPlatform = ((admins ?? []) as { user_id: string | null; email: string | null }[])
    .some((a) => a.user_id === userId || (!!email && a.email?.toLowerCase() === email));
  if (isPlatform) return "platform_admin";

  const home = syntheticTenantId(email);
  if (home !== null) return home === tenantId.toLowerCase() ? null : "other_workspace";

  const { data: others, error: mErr } = await admin.from("tenant_users").select("tenant_id").eq("user_id", userId).neq("tenant_id", tenantId).limit(1);
  if (mErr) return "unknown";
  return others && others.length > 0 ? "other_workspace" : null;
}
