import type { AccountRole } from "../roles";
import type { FinanceCountry } from "../vat/schemes";

// The GCC chart of accounts (design section 5). Set-up shows it with ticks; a row that carries a role cannot be unticked.
// Rows with a VAT role start inactive when the scheme is "none". finance.test.ts checks every role is carried exactly once.

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";
export type AccountSubtype =
  | "current_asset" | "fixed_asset" | "current_liability" | "long_term_liability" | "equity"
  | "revenue" | "other_income" | "cost_of_sales" | "operating_expense" | "other_expense";
export type AccountControl = "ar" | "ap" | "bank" | "inventory" | "vat";

export type TemplateRow = { code: string; name: string; type: AccountType; subtype: AccountSubtype; control?: AccountControl; role?: AccountRole; countries?: FinanceCountry[] };

const a = (code: string, name: string, type: AccountType, subtype: AccountSubtype, extra: Partial<TemplateRow> = {}): TemplateRow => ({ code, name, type, subtype, ...extra });

export const GCC_TEMPLATE: TemplateRow[] = [
  a("1000", "Cash on hand", "asset", "current_asset", { control: "bank" }),
  a("1010", "Main bank account", "asset", "current_asset", { control: "bank" }),
  a("1100", "Trade receivables", "asset", "current_asset", { control: "ar", role: "ar" }),
  a("1110", "Retention receivable", "asset", "current_asset", { role: "retention_receivable" }),
  a("1120", "Prepaid expenses", "asset", "current_asset"),
  a("1130", "Other receivables", "asset", "current_asset"),
  a("1200", "Inventory", "asset", "current_asset", { control: "inventory", role: "inventory" }),
  a("1300", "VAT input", "asset", "current_asset", { control: "vat", role: "vat_input" }),
  a("1500", "Property and equipment", "asset", "fixed_asset"),
  a("1510", "Accumulated depreciation", "asset", "fixed_asset"),
  a("2000", "Trade payables", "liability", "current_liability", { control: "ap", role: "ap" }),
  a("2010", "Goods received not invoiced", "liability", "current_liability", { role: "grni" }),
  a("2020", "Advances from customers", "liability", "current_liability", { role: "customer_advances" }),
  a("2030", "Accrued expenses", "liability", "current_liability"),
  a("2040", "Salaries payable", "liability", "current_liability"),
  a("2100", "VAT output", "liability", "current_liability", { control: "vat", role: "vat_output" }),
  a("2110", "VAT payable", "liability", "current_liability", { role: "vat_payable" }),
  a("2120", "Zakat and income tax provision", "liability", "current_liability", { countries: ["SA"] }),
  a("2200", "End of service benefits", "liability", "long_term_liability"),
  a("2300", "Loans", "liability", "long_term_liability"),
  a("3000", "Share capital", "equity", "equity"),
  a("3010", "Statutory reserve", "equity", "equity"),
  a("3100", "Retained earnings", "equity", "equity", { role: "retained_earnings" }),
  a("3900", "Opening balance equity", "equity", "equity", { role: "opening_equity" }),
  a("4000", "Sales revenue", "income", "revenue", { role: "revenue" }),
  a("4010", "Service revenue", "income", "revenue"),
  a("4020", "Contract revenue", "income", "revenue"),
  a("4090", "Sales returns and allowances", "income", "revenue", { role: "sales_returns" }),
  a("4900", "Other income", "income", "other_income"),
  a("4910", "Foreign exchange gain", "income", "other_income", { role: "fx_gain" }),
  a("5000", "Cost of goods sold", "expense", "cost_of_sales", { role: "cogs" }),
  a("5010", "Cost of services", "expense", "cost_of_sales", { role: "service_cost" }),
  a("5020", "Project costs", "expense", "cost_of_sales", { role: "project_cost" }),
  a("5030", "Purchase price variance", "expense", "cost_of_sales", { role: "price_variance" }),
  a("5040", "Stock adjustments", "expense", "cost_of_sales", { role: "stock_adjustment" }),
  a("5050", "Scrap and write-offs", "expense", "cost_of_sales", { role: "scrap_loss" }),
  a("6000", "Salaries and wages", "expense", "operating_expense"),
  a("6010", "Rent", "expense", "operating_expense"),
  a("6020", "Utilities", "expense", "operating_expense"),
  a("6030", "Communication", "expense", "operating_expense"),
  a("6040", "Travel and transport", "expense", "operating_expense"),
  a("6050", "Marketing", "expense", "operating_expense"),
  a("6060", "Professional fees", "expense", "operating_expense"),
  a("6070", "Office supplies", "expense", "operating_expense"),
  a("6080", "Repairs and maintenance", "expense", "operating_expense"),
  a("6090", "Insurance", "expense", "operating_expense"),
  a("6100", "Government fees", "expense", "operating_expense"),
  a("6110", "Depreciation", "expense", "operating_expense"),
  a("6200", "Bank charges", "expense", "other_expense", { role: "bank_charges" }),
  a("6210", "Foreign exchange loss", "expense", "other_expense", { role: "fx_loss" }),
  a("6220", "Rounding differences", "expense", "other_expense", { role: "rounding" }),
  a("6300", "General purchases and expenses", "expense", "operating_expense", { role: "purchase_expense" }),
  a("6900", "Zakat and income tax expense", "expense", "other_expense", { countries: ["SA"] }),
];

const VAT_ROLES = new Set<AccountRole>(["vat_input", "vat_output", "vat_payable"]);

/** The rows set-up offers for a country and scheme, with the VAT ones inactive when there is no VAT. */
export function templateFor(country: FinanceCountry, noVat: boolean): (TemplateRow & { active: boolean })[] {
  return GCC_TEMPLATE.filter((r) => !r.countries || r.countries.includes(country)).map((r) => ({ ...r, active: !(noVat && r.role && VAT_ROLES.has(r.role)) }));
}
