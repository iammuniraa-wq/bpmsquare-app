import type { RsField, RsTable, RsType } from "./rapidstart";

// Business Central tables written through configuration packages. Numbers, table names, field names and option numbers were read from the
// table and enum objects of the open-source base application (microsoft/BCApps, src/Layers/W1/BaseApp), 2026-12-16.
// The order of the fields is the order the new system applies them in, so a field that others depend on comes first.

const f = (name: string, type: RsType = "code"): RsField => ({ name, type });
const k = (name: string, type: RsType = "code"): RsField => ({ name, type, pk: true });
const t = (id: number, name: string, fields: RsField[]): RsTable => ({ id, name, fields });

export const T = {
  glAccount: t(15, "G/L Account", [k("No."), f("Name", "text"), f("Account Type", "option"), f("Income/Balance", "option"), f("Direct Posting", "bool"), f("Blocked", "bool")]),
  customer: t(18, "Customer", [k("No."), f("Customer Posting Group"), f("VAT Bus. Posting Group"), f("Payment Terms Code")]),
  vendor: t(23, "Vendor", [k("No."), f("Vendor Posting Group"), f("VAT Bus. Posting Group"), f("Payment Terms Code")]),
  item: t(27, "Item", [k("No."), f("Net Weight", "decimal")]),
  salesHeader: t(36, "Sales Header", [
    k("Document Type", "option"), k("No."), f("Sell-to Customer No."), f("Order Date", "date"), f("Currency Code"), f("Payment Terms Code"), f("Location Code"),
    f("External Document No."), f("Requested Delivery Date", "date"),
  ]),
  salesLine: t(37, "Sales Line", [
    k("Document Type", "option"), k("Document No."), k("Line No.", "int"), f("Type", "option"), f("No."), f("Description", "text"), f("Location Code"),
    f("Unit of Measure Code"), f("Quantity", "decimal"), f("Unit Price", "decimal"), f("Line Discount %", "decimal"), f("VAT Prod. Posting Group"),
  ]),
  purchaseHeader: t(38, "Purchase Header", [
    k("Document Type", "option"), k("No."), f("Buy-from Vendor No."), f("Order Date", "date"), f("Currency Code"), f("Payment Terms Code"), f("Location Code"),
    f("Vendor Order No."), f("Expected Receipt Date", "date"),
  ]),
  purchaseLine: t(39, "Purchase Line", [
    k("Document Type", "option"), k("Document No."), k("Line No.", "int"), f("Type", "option"), f("No."), f("Description", "text"), f("Location Code"),
    f("Unit of Measure Code"), f("Quantity", "decimal"), f("Direct Unit Cost", "decimal"), f("Line Discount %", "decimal"), f("VAT Prod. Posting Group"),
  ]),
  // Comment (COMMENT below) is added as the last field when the file is built.
  genJournalLine: t(81, "Gen. Journal Line", [
    k("Journal Template Name"), k("Journal Batch Name"), k("Line No.", "int"), f("Account Type", "option"), f("Account No."), f("Posting Date", "date"),
    f("Document Type", "option"), f("Document No."), f("External Document No."), f("Description", "text"), f("Currency Code"), f("Amount", "decimal"),
    f("Amount (LCY)", "decimal"), f("Bal. Account Type", "option"), f("Bal. Account No."), f("Due Date", "date"),
  ]),
  itemJournalTemplate: t(82, "Item Journal Template", [k("Name"), f("Description", "text"), f("Type", "option")]),
  itemJournalLine: t(83, "Item Journal Line", [
    k("Journal Template Name"), k("Journal Batch Name"), k("Line No.", "int"), f("Item No."), f("Posting Date", "date"), f("Entry Type", "option"), f("Document No."),
    f("Description", "text"), f("Location Code"), f("Bin Code"), f("Lot No."), f("Quantity", "decimal"), f("Amount", "decimal"),
  ]),
  customerPostingGroup: t(92, "Customer Posting Group", [k("Code"), f("Description", "text")]),
  vendorPostingGroup: t(93, "Vendor Posting Group", [k("Code"), f("Description", "text")]),
  inventoryPostingGroup: t(94, "Inventory Posting Group", [k("Code"), f("Description", "text")]),
  itemJournalBatch: t(233, "Item Journal Batch", [k("Journal Template Name"), k("Name"), f("Description", "text")]),
  bankAccount: t(270, "Bank Account", [k("No."), f("Bank Acc. Posting Group"), f("SWIFT Code")]),
  bankAccountPostingGroup: t(277, "Bank Account Posting Group", [k("Code"), f("G/L Account No.")]),
  dimension: t(348, "Dimension", [k("Code"), f("Name", "text")]),
  dimensionValue: t(349, "Dimension Value", [k("Dimension Code"), k("Code"), f("Name", "text")]),
  defaultDimension: t(352, "Default Dimension", [k("Table ID", "int"), k("No."), k("Dimension Code"), f("Dimension Value Code")]),
  itemCategory: t(5722, "Item Category", [k("Code"), f("Description", "text")]),
} as const;

/** Option numbers, from the enum objects. */
export const OPT = {
  accountType: { gl: 0, customer: 1, vendor: 2, bank: 3 },
  documentType: { none: 0, invoice: 2, creditMemo: 3 },
  glAccountType: { posting: 0, heading: 1, total: 2 },
  incomeBalance: { income: 0, balance: 1 },
  orderDocument: 1,
  lineType: { text: 0, item: 2 },
  itemEntry: { positive: 2, negative: 3 },
  itemJournalTemplate: 0,
} as const;

/** Always the last field of a journal line: a line that carries our comment went through every validation before it. */
export const COMMENT: RsField = f("Comment", "text");

/** A copy of a table with the fields the user added on the Fields tab. One that names a standard field only replaces its value. */
export function withFields(table: RsTable, added: RsField[], last: RsField[] = []): RsTable {
  const has = new Set(table.fields.map((x) => x.name.toLowerCase()));
  return { ...table, fields: [...table.fields, ...added.filter((a) => !has.has(a.name.toLowerCase())), ...last] };
}
