import type { AccountRole } from "../roles";

// The posting rules fin_setup seeds (design 6.2). Amount keys are the only vocabulary a rule can use; finance.test.ts posts
// a fixture of every event with the template and checks it balances, and checks the stock movement types against Logistics.

export type RuleSeed = { event: string; amount_key: string; side: "debit" | "credit"; role: AccountRole; match?: Record<string, string>; seq?: number };

const r = (event: string, amount_key: string, side: "debit" | "credit", role: AccountRole, match?: Record<string, string>): RuleSeed => ({ event, amount_key, side, role, ...(match ? { match } : {}) });

/** Stock movement types and where their value goes (debit role, credit role). TRF_* and STS_* carry no value. */
export const STOCK_RULES: Record<string, [AccountRole, AccountRole]> = {
  OPEN: ["inventory", "opening_equity"],
  RCV_PO: ["inventory", "grni"],
  RCV_OTHER: ["inventory", "stock_adjustment"],
  RET_CUST: ["inventory", "cogs"],
  ISS_DLV: ["cogs", "inventory"],
  ISS_WO: ["service_cost", "inventory"],
  ISS_PRJ: ["project_cost", "inventory"],
  RET_SUPP: ["grni", "inventory"],
  SCRAP: ["scrap_loss", "inventory"],
  CNT_GAIN: ["inventory", "stock_adjustment"],
  CNT_LOSS: ["stock_adjustment", "inventory"],
};
export const NO_VALUE_MOVEMENTS = ["TRF_OUT", "TRF_IN", "STS_OUT", "STS_IN"];

export const DEFAULT_RULES: RuleSeed[] = [
  r("invoice.issue", "receivable", "debit", "ar"),
  r("invoice.issue", "taxable", "credit", "revenue"),
  r("invoice.issue", "vat", "credit", "vat_output"),
  r("invoice.issue.advance", "receivable", "debit", "ar"),
  r("invoice.issue.advance", "taxable", "credit", "customer_advances"),
  r("invoice.issue.advance", "vat", "credit", "vat_output"),
  r("invoice.issue.progress", "receivable", "debit", "ar"),
  r("invoice.issue.progress", "retention", "debit", "retention_receivable"),
  r("invoice.issue.progress", "advance_recovered", "debit", "customer_advances"),
  r("invoice.issue.progress", "work_value", "credit", "revenue"),
  r("invoice.issue.progress", "vat", "credit", "vat_output"),
  r("invoice.issue.retention", "receivable", "debit", "ar"),
  r("invoice.issue.retention", "released", "credit", "retention_receivable"),
  r("credit_note.issue", "taxable", "debit", "sales_returns"),
  r("credit_note.issue", "vat", "debit", "vat_output"),
  r("credit_note.issue", "receivable", "credit", "ar"),
  r("payment.in", "charges", "debit", "bank_charges"),
  r("payment.in", "received", "credit", "ar"),
  r("payment.out", "paid", "debit", "ap"),
  r("payment.out", "charges", "debit", "bank_charges"),
  r("allocation.fx", "gain", "credit", "fx_gain"),
  r("allocation.fx", "loss", "debit", "fx_loss"),
  r("bill.post", "received_cost", "debit", "grni"),
  r("bill.post", "price_variance", "debit", "price_variance"),
  r("bill.post", "expense", "debit", "purchase_expense"),
  r("bill.post", "vat", "debit", "vat_input"),
  r("bill.post", "rc_vat_input", "debit", "vat_input"),
  r("bill.post", "rc_vat_output", "credit", "vat_output"),
  r("bill.post", "payable", "credit", "ap"),
  r("bill.credit", "received_cost", "credit", "grni"),
  r("bill.credit", "price_variance", "credit", "price_variance"),
  r("bill.credit", "expense", "credit", "purchase_expense"),
  r("bill.credit", "vat", "credit", "vat_input"),
  r("bill.credit", "rc_vat_input", "credit", "vat_input"),
  r("bill.credit", "rc_vat_output", "debit", "vat_output"),
  r("bill.credit", "payable", "debit", "ap"),
  r("vat.settlement", "output", "debit", "vat_output"),
  r("vat.settlement", "input", "credit", "vat_input"),
  r("vat.settlement", "net", "credit", "vat_payable"),
  ...Object.entries(STOCK_RULES).flatMap(([type, [dr, cr]]) => [
    r("stock.post", "value_debit", "debit", dr, { movement_type: type }),
    r("stock.post", "value_credit", "credit", cr, { movement_type: type }),
  ]),
];
