import type { TenantConfig } from "@/lib/constants";

export type LogisticsSettings = {
  stock_owner: "bpmsquare" | "erp";
  erp_connector: "dynamics365" | "sap_s4" | null;
  default_warehouse_id: string | null;
  controller_user_ids: string[];
  scrap_approval_value: number | null;
  go_live_date: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readLogisticsSettings(config: Pick<TenantConfig, "logistics"> | null | undefined): LogisticsSettings {
  const s = (config?.logistics ?? {}) as Partial<LogisticsSettings>;
  return {
    stock_owner: s.stock_owner === "erp" ? "erp" : "bpmsquare",
    erp_connector: s.erp_connector === "dynamics365" || s.erp_connector === "sap_s4" ? s.erp_connector : null,
    default_warehouse_id: typeof s.default_warehouse_id === "string" && UUID.test(s.default_warehouse_id) ? s.default_warehouse_id : null,
    controller_user_ids: Array.isArray(s.controller_user_ids) ? s.controller_user_ids.filter((x) => typeof x === "string" && UUID.test(x)) : [],
    scrap_approval_value: typeof s.scrap_approval_value === "number" && s.scrap_approval_value >= 0 ? s.scrap_approval_value : null,
    go_live_date: typeof s.go_live_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.go_live_date) ? s.go_live_date : null,
  };
}

/** Who may post count differences, reverse stock documents and approve large or late postings (design Q5). */
export function isStockController(userId: string, role: string, settings: LogisticsSettings): boolean {
  return role === "admin" || settings.controller_user_ids.includes(userId);
}

/** A scrap above the approval value, or an opening balance after go-live, needs a controller. */
export function journalNeedsController(kind: string, value: number, today: string, settings: LogisticsSettings): boolean {
  if (kind === "scrap") return settings.scrap_approval_value != null && value > settings.scrap_approval_value;
  if (kind === "opening") return settings.go_live_date != null && today > settings.go_live_date;
  return false;
}
