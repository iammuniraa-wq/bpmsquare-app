import { roundTo } from "./money";

// Payment reminders, "dunning lite" (design 8.4). Pure. A customer reaches level 1, 2 or 3 when their oldest overdue invoice
// is at least that many days past due (Settings > Finance > Reminder days). Sending is always a person's press.

export type DueItem = { party_id: string; doc_ref: string; due_date: string; open_amount: number };
export type ReminderRow = { party_id: string; level: 1 | 2 | 3; days: number; overdue: number; items: { doc_ref: string; due_date: string; open_amount: number; days: number }[] };

export const daysPast = (due: string, today: string) => Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86400000);

export function reminderLevel(days: number, steps: [number, number, number]): 0 | 1 | 2 | 3 {
  if (days >= steps[2]) return 3;
  if (days >= steps[1]) return 2;
  if (days >= steps[0] && days > 0) return 1;
  return 0;
}

export function remindersDue(items: DueItem[], steps: [number, number, number], today: string, decimals: number): ReminderRow[] {
  const by = new Map<string, ReminderRow>();
  for (const i of items) {
    const amt = Number(i.open_amount);
    if (amt <= 0) continue;
    const days = daysPast(i.due_date, today);
    if (days <= 0) continue;
    const row = by.get(i.party_id) ?? { party_id: i.party_id, level: 1, days: 0, overdue: 0, items: [] };
    row.items.push({ doc_ref: i.doc_ref, due_date: i.due_date, open_amount: amt, days });
    row.overdue = roundTo(row.overdue + amt, decimals);
    row.days = Math.max(row.days, days);
    by.set(i.party_id, row);
  }
  const out: ReminderRow[] = [];
  for (const r of by.values()) {
    const lvl = reminderLevel(r.days, steps);
    if (lvl === 0) continue;
    out.push({ ...r, level: lvl, items: r.items.sort((a, b) => b.days - a.days) });
  }
  return out.sort((a, b) => b.level - a.level || b.overdue - a.overdue);
}

const OPENING = ["A friendly reminder that", "Our records show that", "Despite our earlier reminders,"];
/** The e-mail text for a level. */
export function reminderText(level: 1 | 2 | 3, overdue: string, count: number): string {
  const what = count === 1 ? "one invoice is" : `${count} invoices are`;
  const close = level === 3 ? "Please settle it now or contact us today." : "Please arrange payment, or let us know if it has already been made.";
  return `${OPENING[level - 1]} ${what} past due, ${overdue} in all. Your statement is attached. ${close}`;
}
