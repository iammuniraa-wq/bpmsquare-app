import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { emitInvoiceOverdue } from "@/lib/events/emitters";
import { runPerTenant, softDeadline } from "@/lib/cron/perTenant";
import { readAllPages } from "@/lib/pagedRead";

export const maxDuration = 120;
const BUDGET_MS = 100_000;
const TENANT_MS = 20_000;

// GET /api/events/cron/invoice-overdue -- daily. Emits `invoice.overdue` for
// invoices that are unpaid and past their due date. It only emits: it does
// not change an invoice's status, so nothing a tenant sees today moves.
//
// Each workspace is read on its own, in pages, with its own turn (runPerTenant),
// so one with many overdue invoices cannot use up what the others are given.
// Only invoices that went overdue in the last WINDOW_DAYS are looked at, so a
// missed run still catches up but a years-old unpaid invoice never clogs it;
// the event's natural key makes re-seeing an invoice a no-op.
const WINDOW_DAYS = 7;

type Overdue = { id: string; ref: string | null; account_id: string; contact_id: string | null; total: number | null; paid_amount: number | null; due_date: string | null };

export async function GET(request: NextRequest) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const today = new Date();
  const to = today.toISOString().slice(0, 10);
  const from = new Date(today.getTime() - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);

  const admin = createAdminSupabase();
  const { data: tenants, error } = await readAllPages<{ id: string }>((a, b) => admin.from("tenants").select("id").order("id").range(a, b));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let lookedAt = 0;
  let emitted = 0;
  const { outcomes } = await runPerTenant(tenants ?? [], {
    job: "invoice_overdue",
    admin,
    idOf: (t) => t.id,
    budgetMs: BUDGET_MS,
    tenantMs: TENANT_MS,
    concurrency: 4,
    run: async (t, { deadline }) => {
      // Newest due date first: those are the ones that have no event yet if the turn is not enough for all.
      const { data, error: readError } = await readAllPages<Overdue>((a, b) => admin
        .from("invoices")
        .select("id, ref, account_id, contact_id, total, paid_amount, due_date, status")
        .eq("tenant_id", t.id)
        .in("status", ["sent", "partial", "overdue"])
        .gte("due_date", from)
        .lt("due_date", to)
        .order("due_date", { ascending: false })
        .order("id")
        .range(a, b));
      if (readError) throw new Error(readError.message);
      const stop = softDeadline(deadline, 2_000);
      for (const inv of data ?? []) {
        if (Date.now() > stop) break;
        lookedAt++;
        const outstanding = (inv.total ?? 0) - (inv.paid_amount ?? 0);
        if (outstanding <= 0 || !inv.due_date) continue;
        const ok = await emitInvoiceOverdue(t.id, {
          invoiceId: inv.id, ref: inv.ref, dueDate: inv.due_date, outstanding,
          accountId: inv.account_id, contactId: inv.contact_id,
        });
        if (ok) emitted++;
      }
    },
  });

  const failed = outcomes.filter((o) => !o.ok).length;
  return NextResponse.json({ ok: true, looked_at: lookedAt, emitted, failed });
}
