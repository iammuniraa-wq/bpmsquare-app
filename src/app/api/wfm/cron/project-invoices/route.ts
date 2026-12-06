import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { cronSecretOk } from "@/lib/cronSecret";
import { runPerTenant } from "@/lib/cron/perTenant";
import { readWfmConfigStrict, dateKeyInTz } from "@/lib/wfm/server";
import { createProjectInvoice, projectBillingPreview } from "@/lib/wfm/billingServer";
import { previousMonth } from "@/lib/wfm/billing";


// Capped per route, not via vercel.json. That config carried
// "src/app/api/wfm/**": { maxDuration: 60 } from 2026-10-03 and it never
// took effect -- on 2026-10-07 these routes still ran the full 300s during a
// Supabase connectivity blip, while /api/wfm/summary, the one route with this
// export, stopped at 60. The glob matches directories, not source files. A
// hung request holds a Fluid instance other requests are sharing, so this
// bounds the blast radius as much as the bill.
export const maxDuration = 120;

// GET /api/wfm/cron/project-invoices — month-end auto-draft. Vercel cron
// (vercel.json) -- see api/pricing/cron/retention/route.ts's header for why
// this moved off GitHub Actions on 2026-09-09 (Pro plan lifted the Hobby
// cron-count cap this was working around).
//
// For every tenant with config.wfm.costing.auto_draft_monthly on: each
// top-level, account-linked, active project with hours last month gets a
// draft invoice for that month, one line per sub-project. Idempotent by
// construction -- the double-billing guard in createProjectInvoice refuses
// a period already covered, so a late or repeated run drafts nothing twice.
// Drafts only: nothing is sent to a customer without a person looking.

export async function GET(request: NextRequest) {
  if (!cronSecretOk(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminSupabase();
  const { data: tenants, error } = await admin
    .from("tenants")
    .select("id, slug, features")
    .contains("features", { wfm: true, wfm_projects: true, invoices: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const results: { tenant: string; period: string; drafted: { ref: string; project: string }[]; skipped: { project: string; reason: string }[] }[] = [];

  const { outcomes, notStarted } = await runPerTenant(tenants ?? [], {
    job: "wfm-project-invoices",
    idOf: (t) => t.id as string,
    admin,
    budgetMs: 100_000,
    tenantMs: 45_000,
    run: async (tenant, { deadline }) => {
      const tenantId = tenant.id as string;
      const config = await readWfmConfigStrict(admin, tenantId);
      if (!config.costing.auto_draft_monthly) return;

      const { from, to } = previousMonth(dateKeyInTz(new Date(), config.timezone));
      const { data: projects, error: projErr } = await admin
        .from("wfm_projects")
        .select("id, name, ref")
        .eq("tenant_id", tenantId)
        .is("parent_id", null)
        .not("account_id", "is", null)
        .eq("status", "active");
      if (projErr) {
        results.push({ tenant: tenant.slug as string, period: `${from}..${to}`, drafted: [], skipped: [{ project: "*", reason: projErr.message }] });
        throw new Error(projErr.message);
      }

      const drafted: { ref: string; project: string }[] = [];
      const skipped: { project: string; reason: string }[] = [];
      for (const p of projects ?? []) {
        if (Date.now() > deadline) { skipped.push({ project: "*", reason: "time limit reached: draft the rest from the project page" }); break; }
        const label = [p.ref, p.name].filter(Boolean).join(" ");
        const preview = await projectBillingPreview(admin, tenantId, p.id as string, from, to, "sub_project");
        if ("error" in preview) { skipped.push({ project: label, reason: preview.error }); continue; }
        if (preview.lines.length === 0) continue; // nothing worked, nothing to say
        if (preview.blockers.length > 0 || preview.conflicts.length > 0) {
          skipped.push({ project: label, reason: preview.blockers[0] ?? `already billed on ${preview.conflicts[0].invoice_ref}` });
          continue;
        }
        const made = await createProjectInvoice(admin, tenantId, {
          projectId: p.id as string, from, to, granularity: "sub_project", actorId: null, actorEmail: "month-end auto-draft",
        });
        if ("error" in made) skipped.push({ project: label, reason: made.error });
        else drafted.push({ ref: made.ref, project: label });
      }
      if (drafted.length > 0 || skipped.length > 0) {
        results.push({ tenant: tenant.slug as string, period: `${from}..${to}`, drafted, skipped });
      }
    },
  });

  return NextResponse.json({ ok: true, results, failed: outcomes.filter((o) => !o.ok), notStarted });
}
