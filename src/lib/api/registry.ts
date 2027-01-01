import type { EntityDef } from "./schema";
import { QUOTE_ENTITY } from "./quotes";

/**
 * Entities exposed through the v1 metadata endpoint.
 *
 * Only quotations are described so far -- deliberately. The structure is the
 * point: adding an entity here is a single line plus its EntityDef, and it
 * immediately gains metadata, validation and documentation. The read-only
 * endpoints for accounts/cases/inventory/invoices/purchase-orders exist but
 * have no EntityDef yet, so they are listed as undocumented rather than
 * silently omitted.
 */
export const API_ENTITIES: Record<string, EntityDef> = {
  quotations: QUOTE_ENTITY,
};

export const UNDOCUMENTED_ENDPOINTS = [
  "/api/v1/accounts",
  "/api/v1/cases",
  "/api/v1/employees",
  "/api/v1/inventory",
  "/api/v1/invoices",
  "/api/v1/purchase-orders",
  "/api/v1/products",
  "/api/v1/opportunities",
  "/api/v1/projects",
  "/api/v1/rfqs",
  "/api/v1/estimates",
  "/api/v1/abm-programs",
  "/api/v1/abm-targets",
  "/api/v1/standard-quotes",
  "/api/v1/sales-orders",
  "/api/v1/tenders",
  "/api/v1/warehouses",
  "/api/v1/stock",
  "/api/v1/stock-movements",
  "/api/v1/deliveries",
  "/api/v1/goods-receipts",
  "/api/v1/ledger-accounts",
  "/api/v1/journal-entries",
  "/api/v1/open-items",
  "/api/v1/payments",
  "/api/v1/supplier-bills",
] as const;
