import { NextResponse, type NextRequest } from "next/server";
import { bad, booksBlock, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { decimalsOf, money } from "@/lib/finance/money";
import { remindersDue, reminderText, type DueItem } from "@/lib/finance/reminders";
import { statementSheet } from "@/lib/finance/documents";
import { emailSheet } from "@/lib/finance/send";
import { isSchemaPending } from "@/lib/marketing/pending";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET -- customers past a reminder level, with their overdue invoices and the last reminder sent. POST { account_id, email? }
// -- e-mails that customer's statement with the level's text (through resolveOutbound, in emailSheet) and logs it.
const today = () => new Date().toISOString().slice(0, 10);

async function due(ctx: Exclude<Awaited<ReturnType<typeof financeGuard>>, NextResponse>) {
  const { data, error } = await ctx.admin.from("fin_open_items").select("party_id, doc_ref, due_date, open_amount")
    .eq("tenant_id", ctx.tenantId).eq("control", "ar").eq("status", "open").gt("open_amount", 0).lt("due_date", today()).limit(5000);
  if (error) return { rows: [], error };
  const cur = ctx.books!.base_currency;
  return { rows: remindersDue((data ?? []) as DueItem[], ctx.settings.dunning_days, today(), decimalsOf(cur)), error: null };
}

export async function GET() {
  const ctx = await financeGuard("receivables", "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { rows, error } = await due(ctx);
  if (error) return isSchemaPending(error) ? NextResponse.json({ rows: [], needsDatabaseUpdate: true }) : bad(error.message ?? "Could not load", 500);
  const ids = rows.map((r) => r.party_id);
  const [{ data: names }, { data: log }] = await Promise.all([
    ids.length ? ctx.admin.from("accounts").select("id, name").eq("tenant_id", ctx.tenantId).in("id", ids) : Promise.resolve({ data: [] }),
    ids.length ? ctx.admin.from("fin_dunning_log").select("account_id, level, sent_at").eq("tenant_id", ctx.tenantId).in("account_id", ids).order("sent_at", { ascending: false }).limit(2000) : Promise.resolve({ data: [] }),
  ]);
  const name = new Map(((names ?? []) as { id: string; name: string }[]).map((n) => [n.id, n.name]));
  const last = new Map<string, { level: number; sent_at: string }>();
  for (const l of (log ?? []) as { account_id: string; level: number; sent_at: string }[]) if (!last.has(l.account_id)) last.set(l.account_id, l);
  return NextResponse.json({ steps: ctx.settings.dunning_days, rows: rows.map((r) => ({ ...r, name: name.get(r.party_id) ?? "—", last: last.get(r.party_id) ?? null })) });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("receivables", "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const b = await readJson(req);
  if (!isUuid(b.account_id)) return bad("Choose a customer", 422);
  const { rows } = await due(ctx);
  const row = rows.find((r) => r.party_id === b.account_id);
  if (!row) return bad("This customer has nothing past a reminder level", 409);
  const cur = ctx.books!.base_currency;
  const to = today();
  const sheet = await statementSheet(ctx.admin, ctx.tenantId, row.party_id, `${to.slice(0, 4)}-01-01`, to, cur, decimalsOf(cur));
  if (!sheet) return bad("Not found", 404);
  const { name, ...rest } = sheet;
  const res = await emailSheet(ctx.admin, {
    tenantId: ctx.tenantId, userId: ctx.userId, email: ctx.email, accountId: row.party_id, typed: b.email, sheet: { ...rest, ref: `${rest.ref} ${to}` },
    subject: row.level === 3 ? "Final reminder: overdue invoices" : "Payment reminder",
    text: reminderText(row.level, money(row.overdue, cur), row.items.length), objectType: "accounts", objectId: row.party_id, objectLabel: name,
  });
  if (res.ok) {
    await ctx.admin.from("fin_dunning_log").insert({
      tenant_id: ctx.tenantId, account_id: row.party_id, level: row.level, items: row.items.map((i) => ({ ref: i.doc_ref, amount: i.open_amount, days: i.days })),
      sent_to: typeof b.email === "string" ? b.email.slice(0, 200) : null, sent_by: ctx.userId,
    });
  }
  return res;
}
