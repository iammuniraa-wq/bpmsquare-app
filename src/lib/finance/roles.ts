// Default accounts (design D6): a role names what an amount is; Settings > Finance > Default accounts points it at an account.
// No account number appears in code.

export const ACCOUNT_ROLES = [
  "ar", "ap", "revenue", "sales_returns", "vat_output", "vat_input", "vat_payable", "customer_advances", "retention_receivable",
  "inventory", "grni", "cogs", "service_cost", "project_cost", "price_variance", "stock_adjustment", "scrap_loss",
  "purchase_expense", "bank_charges", "fx_gain", "fx_loss", "rounding", "retained_earnings", "opening_equity",
] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

export const ROLE_LABEL: Record<AccountRole, string> = {
  ar: "Trade receivables", ap: "Trade payables", revenue: "Sales revenue", sales_returns: "Sales returns",
  vat_output: "VAT output", vat_input: "VAT input", vat_payable: "VAT payable", customer_advances: "Advances from customers",
  retention_receivable: "Retention receivable", inventory: "Inventory", grni: "Goods received not invoiced", cogs: "Cost of goods sold",
  service_cost: "Cost of services", project_cost: "Project costs", price_variance: "Purchase price variance",
  stock_adjustment: "Stock adjustments", scrap_loss: "Scrap and write-offs", purchase_expense: "General purchases",
  bank_charges: "Bank charges", fx_gain: "Exchange gain", fx_loss: "Exchange loss", rounding: "Rounding",
  retained_earnings: "Retained earnings", opening_equity: "Opening balance equity",
};

export const isAccountRole = (v: unknown): v is AccountRole => typeof v === "string" && (ACCOUNT_ROLES as readonly string[]).includes(v);
