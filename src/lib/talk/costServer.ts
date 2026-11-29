import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllPages } from "@/lib/pagedRead";
import { talkModel } from "./model";
import { applyCosts, type CostBoqRow, type CostDealLine } from "./cost";
import type { Explore } from "./explore";

// Cost and margin for the in-app Talk to data answer ONLY (owner decision 2026-11-29). The caller has already established that the
// person may view the Pipeline (the same people who see Cost / unit on the BOQ screen). This must never be reached from the v1 API,
// MCP, an export or a saved report: costServer.test.ts fails the build if anything but the ask route imports it, and the shared data
// lists stay free of cost. The explore payload is built after the model has compiled the question, so the model never sees a cost.
//
// Service-role client: every query carries its own tenant_id filter.

const SLICE = 100;
const slices = <T,>(a: readonly T[]) => Array.from({ length: Math.ceil(a.length / SLICE) }, (_, i) => a.slice(i * SLICE, (i + 1) * SLICE));

async function readIn<T>(admin: SupabaseClient, tenantId: string, table: string, cols: string, column: string, ids: readonly string[]): Promise<T[]> {
  const out: T[] = [];
  for (const part of slices([...new Set(ids)])) {
    const { data, error } = await readAllPages((lo, hi) => admin.from(table).select(cols).eq("tenant_id", tenantId).in(column, part).order("id", { ascending: true }).range(lo, hi));
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as unknown as T[]));
  }
  return out;
}

export async function attachCosts(admin: SupabaseClient, tenantId: string, explore: Explore): Promise<Explore> {
  if (!talkModel(explore.object)?.hasCost) return explore;
  const by = explore.object === "tender_boq_lines" ? "line" : "tender";
  try {
    const ids = explore.records.map((r) => r.id);
    const boq = await readIn<CostBoqRow>(admin, tenantId, "tender_boq_lines", "id, opportunity_id, line_id, unit_cost, removed_in_revision", by === "line" ? "id" : "opportunity_id", ids);
    const lines = await readIn<CostDealLine>(admin, tenantId, "opportunity_lines", "id, qty, rate, amount", "id", boq.map((b) => b.line_id).filter((x): x is string => !!x));
    return applyCosts(explore, by, boq, lines);
  } catch (e) {
    console.error("[talk] cost could not be read", (e as Error).message);
    return { ...explore, cost: "failed" };
  }
}
