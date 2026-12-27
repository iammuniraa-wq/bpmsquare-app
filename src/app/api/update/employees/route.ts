import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, getAuthUser, createAdminSupabase } from "@/lib/supabase-server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { revokeFaceEnrollment } from "@/lib/wfm/faceEnrollment";
import { removeProfilePhoto } from "@/lib/wfm/profilePhoto";
import { tenantHasFeature } from "@/lib/tenant";
import { readImportBody } from "@/lib/import/server";
import { summariseUpdate, updateRows, type PreparedUpdate } from "@/lib/import/updateServer";
import type { RowOutcome } from "@/lib/import/types";

// Mirrors src/app/api/employees/[id]/route.ts PATCH -- employee_code is
// deliberately absent (system-generated and immutable, owner decision
// 2026-08-15), and so are the WFM operational columns (shift/site/
// supervisor/wfm_role), which belong to the WFM screens, not a bulk file.
const ALLOWED = [
  "first_name", "last_name", "email", "phone",
  "department", "designation", "valid_from", "valid_to", "status",
];

export async function POST(request: NextRequest) {
  let supabase, tenantId, role;
  try {
    ({ supabase, tenantId, role } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  // A tenant without the module cannot read or write its data in bulk
  // either -- the gate is the same question the nav and the v1 API ask.
  const gate = await assertObjectFeature(tenantId, "employees");
  if (gate) return gate;
  if (role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!(await tenantHasFeature(supabase, tenantId, "business_roles"))) {
    return NextResponse.json({ error: "Business Roles isn't enabled for your workspace" }, { status: 403 });
  }

  const rows = readImportBody(await request.json());
  if (!rows) return NextResponse.json({ error: "No rows provided" }, { status: 400 });

  const prepared: PreparedUpdate[] = [];
  const outcomes: RowOutcome[] = [];

  for (const { rowNum, values } of rows) {
    const id = values.id?.trim();
    if (!id) {
      outcomes.push({ rowNum, status: "failed", reason: "Record ID is required to update a row" });
      continue;
    }

    const patch: Record<string, unknown> = {};
    for (const key of ALLOWED) if (key in values) patch[key] = values[key] || null;

    const custom: Record<string, string> = {};
    for (const [key, value] of Object.entries(values)) {
      if (key.startsWith("cf_") && value?.trim()) custom[key] = value.trim();
    }
    if (Object.keys(custom).length > 0) patch.custom_data = custom;

    if (Object.keys(patch).length === 0) {
      outcomes.push({ rowNum, status: "skipped", reason: "No mapped columns to update" });
      continue;
    }

    prepared.push({ rowNum, id, patch });
  }

  if (prepared.length === 0) return NextResponse.json(summariseUpdate(outcomes));
  const user = await getAuthUser();
  const result = await updateRows(supabase, "employees", tenantId, prepared, outcomes, {
    objectType: "employees", labelField: "first_name", actorId: user?.id, actorEmail: user?.email,
  });

  // "Deactivated must also mean un-enrolled" -- the WFM PATCH route revokes
  // face enrollment on status->inactive, but this bulk path bypassed it, so
  // a Data Workbench deactivation left AWS templates + enrollment photos
  // live and the row `active` (biometric data outliving employment -- DPDP).
  // Revoke for every row this file set inactive. Best-effort, never fails
  // the import; the ids are the ones we just updated in-tenant.
  const deactivatedIds = prepared
    .filter((p) => p.patch.status === "inactive")
    .map((p) => p.id);
  if (deactivatedIds.length > 0) {
    const admin = createAdminSupabase();
    await Promise.all(
      deactivatedIds.map((id) =>
        Promise.all([
          revokeFaceEnrollment(admin, tenantId, id).catch((e) =>
            console.error("DW employee deactivate: face revoke failed:", (e as Error).message)
          ),
          removeProfilePhoto(admin, tenantId, id).catch((e) =>
            console.error("DW employee deactivate: profile photo delete failed:", (e as Error).message)
          ),
        ])
      )
    );
  }

  return NextResponse.json(result);
}
