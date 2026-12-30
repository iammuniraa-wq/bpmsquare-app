import "server-only";
import { isUuid, type LgCtx } from "./server";

export type CountRow = Record<string, unknown> & { id: string; ref: string; status: string; warehouse_id: string; blind: boolean };

export async function loadCount({ admin, tenantId }: LgCtx, id: string): Promise<CountRow | null> {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("stock_counts").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return data as CountRow | null;
}

/** A blind count never tells anyone but a stock controller what the books say, until it is posted. */
export function hideBook<T extends Record<string, unknown>>(lines: T[], count: { blind: boolean; status: string }, controller: boolean): T[] {
  if (!count.blind || controller || count.status === "posted") return lines;
  return lines.map((l) => ({ ...l, book_qty: null }));
}
