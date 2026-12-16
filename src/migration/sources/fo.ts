import type { Metric, ObjectId, OnlineClient, OnlinePack, SourceCompany, SourceRow } from "../contract";
import { all, lit, page, parseState, pick, scalar } from "../online/odata";
import { defaultDimensions, ledgerStep, packageObjects, packageRead } from "./foBalances";

// Finance & Operations as the OLD system, read over the public data entities (OData). Company filter = dataAreaId with cross-company=true.
// Names confirmed against a real F&O (the PCBS connector, ux-kit-pcbs-wt/src/lib/connectors/d365/catalog.ts and its 2026-12-07 UAT notes) carry no mark.
// Everything else is marked UNVERIFIED, with its Microsoft Learn status; a wrong name shows up as a clear 400/404 from the system on the first read.

type Spec = {
  /** Entity set under /data. */
  set: string;
  /** Per field of the object: the column of the entity (null = this system has none). */
  columns: Record<string, string | null>;
  /** false: shared by all companies (no dataAreaId). */
  perCompany: boolean;
  /** Extra OData filter text. */
  filter?: string;
  /** Columns to $select when they differ from the mapped ones (derived columns are not selected). */
  raw?: string[];
  /** Raw column holding the default-dimension display value; it becomes the derived column Dimensions ("Name=Value;..."). */
  dims?: string;
  /** Computed columns added to the row. */
  derive?: (rec: Record<string, unknown>, row: SourceRow) => void;
};

const mainAccountKind = (v: unknown): string => {
  const t = String(v ?? "").toLowerCase();
  if (t.includes("revenue")) return "revenue";
  if (t.includes("expense")) return "expense";
  if (t === "total" || t.includes("endtotal")) return "total";
  if (t.includes("header") || t.includes("begintotal")) return "heading";
  return "balance_sheet";
};

const SPECS: Partial<Record<ObjectId, Spec>> = {
  main_accounts: {
    // UNVERIFIED: MainAccounts / MainAccountType values; the chart of accounts is appended to the filter at read time.
    set: "MainAccounts", perCompany: false,
    columns: { number: "MainAccountId", name: "Name", type: "AccountKind", blocked: null }, raw: ["MainAccountId", "Name", "MainAccountType"],
    derive: (r, row) => { row.AccountKind = mainAccountKind(r.MainAccountType); },
  },
  dimension_values: {
    // The columns are those of FinancialDimensionValueEntity on Learn (common-data-model, FinancialDimensions); UNVERIFIED: the OData set name FinancialDimensionValues.
    // Values of this company and values shared by all companies (empty LegalEntityId).
    set: "FinancialDimensionValues", perCompany: false, filter: "LegalEntityId eq '@company' or LegalEntityId eq ''",
    columns: { dimension: "FinancialDimension", value: "DimensionValue", name: "Description" },
  },
  payment_terms: {
    // UNVERIFIED: PaymentTerms, Name, Description, NumberOfDays, NumberOfMonths.
    set: "PaymentTerms", perCompany: true,
    columns: { code: "Name", name: "Description", days: "NumberOfDays", months: "NumberOfMonths", end_of_month: null },
  },
  customer_groups: { set: "CustomerGroups", perCompany: true, columns: { code: "CustomerGroupId", name: "Description" } }, // UNVERIFIED
  vendor_groups: { set: "VendorGroups", perCompany: true, columns: { code: "VendorGroupId", name: "Description" } }, // UNVERIFIED
  item_groups: { set: "ItemGroups", perCompany: true, columns: { code: "ItemGroupId", name: "Name" } }, // UNVERIFIED
  units: { set: "UnitsOfMeasure", perCompany: false, columns: { code: "UnitSymbol", name: "Description" } }, // UNVERIFIED
  warehouses: { set: "Warehouses", perCompany: true, columns: { code: "WarehouseId", name: "WarehouseName", site: "OperationalSiteId" } },
  customers: {
    set: "CustomersV3", perCompany: true,
    // Confirmed: the account, name, group, city, country, phone, e-mail. UNVERIFIED: currency, payment terms, tax group, tax number, address street / zip, credit limit,
    // the hold status and DefaultDimensionDisplayValue (its dimension names come from FinancialDimensionValues).
    columns: {
      number: "CustomerAccount", name: "OrganizationName", group: "CustomerGroupId", currency: "SalesCurrencyCode", payment_terms: "PaymentTerms",
      tax_group: "CustomerTaxGroup", tax_number: "TaxExemptNumber", address: "AddressStreet", city: "AddressCity", postcode: "AddressZipCode",
      country: "AddressCountryRegionId", phone: "PrimaryContactPhone", email: "PrimaryContactEmail", credit_limit: "CreditLimit", blocked: "OnHold", dimensions: "Dimensions",
    },
    dims: "DefaultDimensionDisplayValue",
    raw: ["CustomerAccount", "OrganizationName", "CustomerGroupId", "SalesCurrencyCode", "PaymentTerms", "CustomerTaxGroup", "TaxExemptNumber", "AddressStreet", "AddressCity",
      "AddressZipCode", "AddressCountryRegionId", "PrimaryContactPhone", "PrimaryContactEmail", "CreditLimit", "CustomerHoldStatus", "DefaultDimensionDisplayValue"],
    derive: (r, row) => { row.OnHold = !!r.CustomerHoldStatus && String(r.CustomerHoldStatus) !== "No"; }, // UNVERIFIED: CustomerHoldStatus
  },
  vendors: {
    set: "VendorsV2", perCompany: true,
    columns: {
      number: "VendorAccountNumber", name: "VendorOrganizationName", group: "VendorGroupId", currency: "CurrencyCode", payment_terms: "PaymentTerms",
      tax_group: "TaxGroup", tax_number: "TaxRegistrationNumber", address: "AddressStreet", city: "AddressCity", postcode: "AddressZipCode",
      country: "AddressCountryRegionId", phone: "PrimaryPhoneNumber", email: "PrimaryEmailAddress", blocked: "OnHold", dimensions: "Dimensions",
    },
    dims: "DefaultDimensionDisplayValue",
    raw: ["VendorAccountNumber", "VendorOrganizationName", "VendorGroupId", "CurrencyCode", "PaymentTerms", "TaxGroup", "TaxRegistrationNumber", "AddressStreet", "AddressCity",
      "AddressZipCode", "AddressCountryRegionId", "PrimaryPhoneNumber", "PrimaryEmailAddress", "VendorHoldStatus", "DefaultDimensionDisplayValue"],
    derive: (r, row) => { row.OnHold = !!r.VendorHoldStatus && String(r.VendorHoldStatus) !== "No"; }, // UNVERIFIED: VendorHoldStatus
  },
  items: {
    // Confirmed: ItemNumber, SearchName, ProductGroupId, ProductType, PurchasePrice. UNVERIFIED: InventoryUnitSymbol, SalesPrice, the sales tax group column, NetWeight.
    set: "ReleasedProductsV2", perCompany: true,
    columns: {
      number: "ItemNumber", name: "SearchName", group: "ProductGroupId", type: "ProductType", unit: "InventoryUnitSymbol", sales_price: "SalesPrice",
      cost_price: "PurchasePrice", tax_group: "SalesSalesTaxItemGroupCode", net_weight: "NetWeight", barcode: null, blocked: null,
    },
  },
  bank_accounts: {
    // UNVERIFIED: the whole entity (BankAccounts) and its columns.
    set: "BankAccounts", perCompany: true,
    columns: { code: "BankAccountId", name: "Name", bank_number: "BankAccountNumber", iban: "IBAN", swift: "SWIFTNo", currency: "CurrencyCode", account: "MainAccount" },
  },
  sales_orders: {
    // UNVERIFIED: the enum literal in the filter and the columns.
    set: "SalesOrderHeadersV2", perCompany: true, filter: "SalesOrderStatus eq Microsoft.Dynamics.DataEntities.SalesStatus'Backorder'",
    columns: {
      number: "SalesOrderNumber", party: "OrderingCustomerAccountNumber", order_date: "OrderCreationDateTime", delivery_date: "RequestedShippingDate",
      reference: "CustomerRequisitionNumber", currency: "CurrencyCode", payment_terms: "PaymentTermsName", warehouse: "DefaultShippingWarehouseId", dimensions: "Dimensions",
    },
    dims: "DefaultDimensionDisplayValue",
  },
  sales_order_lines: {
    set: "SalesOrderLines", perCompany: true, filter: "RemainingSalesQuantity gt 0", // UNVERIFIED: RemainingSalesQuantity
    columns: {
      order: "SalesOrderNumber", line: "LineCreationSequenceNumber", item: "ItemNumber", description: "LineDescription", quantity: "RemainingSalesQuantity",
      unit: "SalesUnitSymbol", price: "SalesPrice", discount_pct: "LineDiscountPercentage", warehouse: "ShippingWarehouseId", tax_group: "ItemSalesTaxGroupCode", dimensions: null, // line dimensions are not read
    },
  },
  purchase_orders: {
    set: "PurchaseOrderHeadersV2", perCompany: true, filter: "PurchaseOrderStatus eq Microsoft.Dynamics.DataEntities.PurchStatus'Backorder'", // UNVERIFIED
    columns: {
      number: "PurchaseOrderNumber", party: "OrderVendorAccountNumber", order_date: "OrderCreationDateTime", delivery_date: "RequestedDeliveryDate",
      reference: "VendorOrderReference", currency: "CurrencyCode", payment_terms: "PaymentTermsName", warehouse: "DefaultReceivingWarehouseId", dimensions: "Dimensions",
    },
    dims: "DefaultDimensionDisplayValue",
  },
  purchase_order_lines: {
    set: "PurchaseOrderLinesV2", perCompany: true, filter: "RemainingPurchaseQuantity gt 0", // UNVERIFIED: RemainingPurchaseQuantity
    columns: {
      order: "PurchaseOrderNumber", line: "LineNumber", item: "ItemNumber", description: "ProductName", quantity: "RemainingPurchaseQuantity",
      unit: "PurchaseUnitSymbol", price: "PurchasePrice", discount_pct: "LineDiscountPercentage", warehouse: "ReceivingWarehouseId", tax_group: "ItemPurchaseTaxGroupCode", dimensions: null,
    },
  },
};

// Balances and open transactions are not plain entity rows: ledger_balances and ledger_history are summed from GeneralJournalAccountEntries with the
// running sums in the cursor; open customer and vendor transactions, stock on hand and bank go through a named export data project (foBalances.ts).
// Control totals have no independent read over OData or the package API (the same entries or the same export would be read again), so total() is null.

const LEDGER = { ledger_balances: { account: "MainAccount", dimensions: "Dimensions", debit: "Debit", credit: "Credit" },
  ledger_history: { period: "Period", account: "MainAccount", dimensions: "Dimensions", debit: "Debit", credit: "Credit" } } as const;
const PACKAGE_COLUMNS: Partial<Record<ObjectId, Record<string, string | null>>> = {
  customer_invoices: { number: "Invoice", party: "Party", date: "TransDate", due_date: "DueDate", description: "Description", currency: "CurrencyCode", amount: "Amount", amount_lcy: "AmountLcy", dimensions: null },
  vendor_invoices: { number: "Invoice", party: "Party", date: "TransDate", due_date: "DueDate", description: "Description", currency: "CurrencyCode", amount: "Amount", amount_lcy: "AmountLcy", dimensions: null },
  stock_on_hand: { item: "Item", warehouse: "Warehouse", location: "Location", batch: "Batch", quantity: "Quantity", value: "Value" },
  bank_balances: { bank: "Bank", currency: "CurrencyCode", amount: "Amount", amount_lcy: "AmountLcy" },
};

const columnsOf = (spec: Spec): string[] => [...new Set(Object.values(spec.columns).filter((c): c is string => !!c))];
const rawColumns = (spec: Spec): string[] => spec.raw ?? [...columnsOf(spec).filter((c) => c !== "Dimensions"), ...(spec.dims ? [spec.dims] : [])];

const chartCache = new WeakMap<OnlineClient, Map<string, string | null>>();
async function chartOf(client: OnlineClient, company: string): Promise<string | null> {
  let m = chartCache.get(client);
  if (!m) chartCache.set(client, (m = new Map()));
  if (m.has(company)) return m.get(company) ?? null;
  let coa: string | null = null;
  try {
    // UNVERIFIED: Ledgers, PrimaryForLegalEntity, ChartOfAccounts.
    const r = await all(client, `/data/Ledgers?cross-company=true&$filter=PrimaryForLegalEntity eq ${lit(company)}&$select=ChartOfAccounts`);
    coa = r.length ? (scalar(r[0].ChartOfAccounts) as string | null) : null;
  } catch { coa = null; }
  m.set(company, coa);
  return coa;
}

export const foSource: OnlinePack = {
  id: "fo",
  ownTotals: [],
  columns: (object) => ({ ...(SPECS[object]?.columns ?? LEDGER[object as keyof typeof LEDGER] ?? PACKAGE_COLUMNS[object] ?? {}) }),

  async companies(client): Promise<SourceCompany[]> {
    const legal = await all(client, "/data/LegalEntities?$select=LegalEntityId,Name"); // UNVERIFIED: LegalEntities columns
    let currency = new Map<string, string>();
    try {
      // UNVERIFIED: Ledgers, AccountingCurrency.
      const l = await all(client, "/data/Ledgers?cross-company=true&$select=PrimaryForLegalEntity,AccountingCurrency");
      currency = new Map(l.filter((r) => r.PrimaryForLegalEntity && r.AccountingCurrency).map((r) => [String(r.PrimaryForLegalEntity), String(r.AccountingCurrency)]));
    } catch { /* the currency stays unknown; the user sets it in the company table */ }
    return legal.filter((r) => r.LegalEntityId).map((r) => ({ code: String(r.LegalEntityId), name: String(r.Name ?? ""), currency: currency.get(String(r.LegalEntityId)) ?? null }));
  },

  async read(client, object, ctx) {
    if (object === "ledger_balances" || object === "ledger_history") return ledgerStep(client, object, ctx);
    if (packageObjects().includes(object)) return packageRead(client, object, ctx);
    const spec = SPECS[object];
    if (!spec) return { rows: [], next: null };
    // A cursor that is not an address means the runner handed back a state this entity never produced.
    if (parseState(ctx.cursor)) return { rows: [], next: null };
    const filters: string[] = [];
    if (spec.perCompany) filters.push(`dataAreaId eq ${lit(ctx.company)}`);
    if (spec.filter) filters.push(spec.filter.replace("@company", ctx.company.replace(/'/g, "''")));
    if (object === "main_accounts") {
      const coa = await chartOf(client, ctx.company);
      if (coa) filters.push(`ChartOfAccounts eq ${lit(coa)}`);
    }
    const cols = rawColumns(spec);
    const q = [spec.perCompany ? "cross-company=true" : "", filters.length ? `$filter=${encodeURIComponent(filters.join(" and "))}` : "", `$select=${cols.join(",")}`].filter(Boolean).join("&");
    const p = await page(client, `/data/${spec.set}?${q}`, ctx.cursor);
    const rows: SourceRow[] = [];
    for (const rec of p.value) {
      const row = pick(rec, cols);
      spec.derive?.(rec, row);
      if (spec.dims) row.Dimensions = await defaultDimensions(client, ctx.company, rec[spec.dims]);
      rows.push(row);
    }
    return { rows, next: p.next };
  },

  // No independent read exists for any metric (see above); "Not read" is better than a number taken from the same rows.
  async total(_client: OnlineClient, _metric: Metric): Promise<number | null> {
    return null;
  },
};
