import type { FieldDef, GroupId, ListId, ObjectDef, ObjectId } from "../contract";

// The common model every old system is read into and every new system is loaded from. Order of OBJECTS = load order.

const t = (id: string, label: string, o: Partial<FieldDef> = {}): FieldDef => ({ id, label, type: "text", ...o });
const n = (id: string, label: string, o: Partial<FieldDef> = {}): FieldDef => ({ id, label, type: "number", ...o });
const d = (id: string, label: string, o: Partial<FieldDef> = {}): FieldDef => ({ id, label, type: "date", ...o });
const b = (id: string, label: string, o: Partial<FieldDef> = {}): FieldDef => ({ id, label, type: "bool", ...o });

const currency = t("currency", "Currency", { list: "currency", max: 10 });
/** "Name=Value;Name=Value" in the order of the old system, for example "Department=010;CostCenter=200". */
const dims = t("dimensions", "Dimensions", { max: 400 });

const party = (who: "customer" | "vendor"): FieldDef[] => [
  t("number", "Number", { required: true, max: 20 }),
  t("name", "Name", { required: true, max: 100, personal: true }),
  t("group", "Group", { required: true, list: who === "customer" ? "customer_group" : "vendor_group", max: 20 }),
  currency,
  t("payment_terms", "Payment terms", { list: "payment_terms", max: 10 }),
  t("tax_group", "Tax group", { list: "tax_group", max: 20 }),
  t("tax_number", "Tax number", { max: 35, personal: true }),
  t("address", "Address", { max: 250, personal: true }),
  t("city", "City", { max: 60, personal: true }),
  t("postcode", "Postcode", { max: 20, personal: true }),
  t("country", "Country", { list: "country", max: 10 }),
  t("phone", "Phone", { max: 30, personal: true }),
  t("email", "E-mail", { max: 80, personal: true }),
  ...(who === "customer" ? [n("credit_limit", "Credit limit")] : []),
  b("blocked", "Blocked"),
  dims,
];

const orderHead = (who: "customer" | "vendor"): FieldDef[] => [
  t("number", "Number", { required: true, max: 20 }),
  t("party", who === "customer" ? "Customer" : "Vendor", { required: true, ref: who === "customer" ? "customers" : "vendors", max: 20 }),
  d("order_date", "Order date", { required: true }),
  d("delivery_date", "Delivery date"),
  t("reference", who === "customer" ? "Customer reference" : "Vendor reference", { max: 35 }),
  currency,
  t("payment_terms", "Payment terms", { list: "payment_terms", max: 10 }),
  t("warehouse", "Warehouse", { list: "warehouse", max: 10 }),
  dims,
];

const orderLine = (head: ObjectId): FieldDef[] => [
  t("order", "Order", { required: true, ref: head, max: 20 }),
  n("line", "Line", { required: true }),
  t("item", "Item", { ref: "items", max: 20 }),
  t("description", "Description", { max: 100 }),
  // What is still to be delivered, not the quantity first ordered.
  n("quantity", "Open quantity", { required: true }),
  t("unit", "Unit", { list: "unit", max: 10 }),
  n("price", "Price", { required: true }),
  n("discount_pct", "Discount %"),
  t("warehouse", "Warehouse", { list: "warehouse", max: 10 }),
  t("tax_group", "Item tax group", { list: "item_tax_group", max: 20 }),
  dims,
];

const openInvoice = (who: "customer" | "vendor"): FieldDef[] => [
  t("number", "Invoice", { required: true, max: 20 }),
  t("party", who === "customer" ? "Customer" : "Vendor", { required: true, ref: who === "customer" ? "customers" : "vendors", max: 20 }),
  d("date", "Date", { required: true }),
  d("due_date", "Due date"),
  t("description", "Description", { max: 100 }),
  currency,
  // Positive = the normal direction: a customer owes us, we owe a vendor. A credit note or a prepayment is negative.
  n("amount", "Open amount", { required: true }),
  n("amount_lcy", "Open amount in company currency", { required: true }),
  dims,
];

const ledger: FieldDef[] = [
  t("account", "Account", { required: true, list: "main_account", max: 20 }),
  dims,
  // Company currency, both zero or positive; one of the two is 0.
  n("debit", "Debit", { required: true }),
  n("credit", "Credit", { required: true }),
];

export const OBJECTS: readonly ObjectDef[] = [
  {
    id: "main_accounts", label: "Chart of accounts", group: "setup", key: ["number"], title: "name", needs: [], provides: "main_account",
    // type: balance_sheet | revenue | expense | heading | total
    fields: [t("number", "Number", { required: true, max: 20 }), t("name", "Name", { required: true, max: 60 }), t("type", "Type", { required: true, max: 20 }), b("blocked", "Blocked")],
  },
  {
    id: "dimension_values", label: "Dimensions", group: "setup", key: ["dimension", "value"], title: "name", needs: [], provides: "dimension_value",
    fields: [t("dimension", "Dimension", { required: true, list: "dimension_name", max: 20 }), t("value", "Value", { required: true, max: 20 }), t("name", "Name", { max: 60 })],
  },
  {
    id: "payment_terms", label: "Payment terms", group: "setup", key: ["code"], title: "name", needs: [], provides: "payment_terms",
    fields: [t("code", "Code", { required: true, max: 10 }), t("name", "Name", { max: 60 }), n("days", "Days"), n("months", "Months"), b("end_of_month", "From end of month")],
  },
  {
    id: "customer_groups", label: "Customer groups", group: "setup", key: ["code"], title: "name", needs: ["payment_terms"], provides: "customer_group",
    fields: [t("code", "Code", { required: true, max: 20 }), t("name", "Name", { max: 60 })],
  },
  {
    id: "vendor_groups", label: "Vendor groups", group: "setup", key: ["code"], title: "name", needs: ["payment_terms"], provides: "vendor_group",
    fields: [t("code", "Code", { required: true, max: 20 }), t("name", "Name", { max: 60 })],
  },
  {
    id: "item_groups", label: "Item groups", group: "setup", key: ["code"], title: "name", needs: [], provides: "item_group",
    fields: [t("code", "Code", { required: true, max: 20 }), t("name", "Name", { max: 60 })],
  },
  {
    id: "units", label: "Units", group: "setup", key: ["code"], title: "name", needs: [], provides: "unit",
    fields: [t("code", "Code", { required: true, max: 10 }), t("name", "Name", { max: 60 })],
  },
  {
    id: "warehouses", label: "Warehouses", group: "setup", key: ["code"], title: "name", needs: [], provides: "warehouse",
    fields: [t("code", "Code", { required: true, max: 10 }), t("name", "Name", { max: 60 }), t("site", "Site", { max: 10 })],
  },

  { id: "customers", label: "Customers", group: "master", key: ["number"], title: "name", needs: ["customer_groups", "payment_terms"], fields: party("customer") },
  { id: "vendors", label: "Vendors", group: "master", key: ["number"], title: "name", needs: ["vendor_groups", "payment_terms"], fields: party("vendor") },
  {
    id: "items", label: "Items", group: "master", key: ["number"], title: "name", needs: ["item_groups", "units"],
    fields: [
      t("number", "Number", { required: true, max: 20 }),
      t("name", "Name", { required: true, max: 100 }),
      t("group", "Group", { list: "item_group", max: 20 }),
      // type: stock | service
      t("type", "Type", { required: true, max: 10 }),
      t("unit", "Unit", { required: true, list: "unit", max: 10 }),
      n("sales_price", "Sales price"),
      n("cost_price", "Cost price"),
      t("tax_group", "Item tax group", { list: "item_tax_group", max: 20 }),
      n("net_weight", "Net weight"),
      t("barcode", "Barcode", { max: 80 }),
      b("blocked", "Blocked"),
    ],
  },
  {
    id: "bank_accounts", label: "Bank accounts", group: "master", key: ["code"], title: "name", needs: ["main_accounts"],
    fields: [
      t("code", "Code", { required: true, max: 10 }),
      t("name", "Name", { required: true, max: 60 }),
      t("bank_number", "Account number", { max: 34, personal: true }),
      t("iban", "IBAN", { max: 48, personal: true }),
      t("swift", "SWIFT", { max: 11 }),
      currency,
      t("account", "Ledger account", { list: "main_account", max: 20 }),
    ],
  },

  { id: "sales_orders", label: "Sales orders", group: "documents", key: ["number"], title: "number", needs: ["customers"], fields: orderHead("customer") },
  { id: "sales_order_lines", label: "Sales order lines", group: "documents", key: ["order", "line"], title: "description", needs: ["sales_orders", "items"], fields: orderLine("sales_orders") },
  { id: "purchase_orders", label: "Purchase orders", group: "documents", key: ["number"], title: "number", needs: ["vendors"], fields: orderHead("vendor") },
  { id: "purchase_order_lines", label: "Purchase order lines", group: "documents", key: ["order", "line"], title: "description", needs: ["purchase_orders", "items"], fields: orderLine("purchase_orders") },
  { id: "customer_invoices", label: "Open customer invoices", group: "documents", key: ["party", "number"], title: "number", needs: ["customers"], fields: openInvoice("customer") },
  { id: "vendor_invoices", label: "Open vendor invoices", group: "documents", key: ["party", "number"], title: "number", needs: ["vendors"], fields: openInvoice("vendor") },

  { id: "ledger_balances", label: "Ledger balances", group: "balances", key: ["account", "dimensions"], title: "account", needs: ["main_accounts", "dimension_values"], fields: ledger },
  {
    id: "stock_on_hand", label: "Stock on hand", group: "balances", key: ["item", "warehouse", "location", "batch"], title: "item", needs: ["items", "warehouses"],
    fields: [
      t("item", "Item", { required: true, ref: "items", max: 20 }),
      t("warehouse", "Warehouse", { list: "warehouse", max: 10 }),
      t("location", "Location", { max: 20 }),
      t("batch", "Batch", { max: 20 }),
      n("quantity", "Quantity", { required: true }),
      n("value", "Value", { required: true }),
    ],
  },
  {
    id: "bank_balances", label: "Bank balances", group: "balances", key: ["bank"], title: "bank", needs: ["bank_accounts"],
    fields: [
      t("bank", "Bank account", { required: true, ref: "bank_accounts", max: 10 }),
      currency,
      n("amount", "Balance", { required: true }),
      n("amount_lcy", "Balance in company currency", { required: true }),
    ],
  },
  {
    // The net movement of each month, never single transactions. period = first day of the month.
    id: "ledger_history", label: "Monthly ledger history", group: "balances", key: ["period", "account", "dimensions"], title: "account", needs: ["main_accounts", "dimension_values"], optional: true,
    fields: [d("period", "Month", { required: true }), ...ledger],
  },
];

export const OBJECT_BY_ID: Readonly<Record<ObjectId, ObjectDef>> = Object.fromEntries(OBJECTS.map((o) => [o.id, o])) as Record<ObjectId, ObjectDef>;

/** Objects whose own number gets the company prefix, so two merged companies cannot clash. */
/** Whether any value of this object is looked up in the list. "Name=Value" dimensions draw on the dimension values. */
export const usesList = (def: ObjectDef, list: ListId): boolean => def.fields.some((f) => f.list === list || (list === "dimension_value" && f.id === "dimensions"));

export const PREFIXED: ReadonlySet<ObjectId> = new Set<ObjectId>(["customers", "vendors", "items", "bank_accounts", "sales_orders", "purchase_orders"]);

export const GROUP_LABEL: Record<GroupId, string> = { setup: "Set-up", master: "Master data", documents: "Open documents", balances: "Opening balances" };
export const LIST_LABEL: Record<ListId, string> = {
  currency: "Currencies", country: "Countries", unit: "Units", payment_terms: "Payment terms", customer_group: "Customer groups", vendor_group: "Vendor groups",
  item_group: "Item groups", warehouse: "Warehouses", tax_group: "Tax groups", item_tax_group: "Item tax groups", main_account: "Ledger accounts",
  dimension_name: "Dimension names", dimension_value: "Dimension values",
};
