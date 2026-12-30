"use client";

import type { Warehouse, WarehouseBin } from "@/lib/logistics/types";
import { useLoad } from "./kit";

export function useWarehouses() {
  const { data } = useLoad<{ warehouses: Warehouse[]; controller: boolean; settings: { default_warehouse_id: string | null }; needsDatabaseUpdate?: boolean }>("/api/logistics/settings");
  return data;
}

/** Bin options of a warehouse that uses bins; undefined otherwise, so no bin column is shown. */
export function useBins(warehouse: Warehouse | undefined) {
  const { data } = useLoad<{ rows: WarehouseBin[] }>(warehouse?.bins_enabled ? `/api/logistics/warehouses/${warehouse.id}/bins` : null);
  if (!warehouse?.bins_enabled) return undefined;
  return (data?.rows ?? []).filter((b) => b.status === "active" && !b.is_blocked).map((b) => ({ id: b.id, label: b.code }));
}
