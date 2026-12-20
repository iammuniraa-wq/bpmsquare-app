// Which column of a file is which field. Headings are compared without case, spaces and punctuation, so "Account Num", "AccountNum" and "ACCOUNT_NUM" are one.
import type { ObjectId } from "../contract";
import { OBJECT_BY_ID } from "../model/objects";

export const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// Names the old systems and their export screens use. Written as people see them; compared through norm().
const split = (s: string): string[] => s.split(/\s*,\s*/).map(norm);

type Aliases = Record<string, string[]>;
const A = (o: Record<string, string>): Aliases => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, split(v)]));

const GENERIC: Aliases = A({
  number: "No., No, AccountNum, Account Number, ItemId, Item No., Number, Id, Code, Nbr, Num",
  code: "Code, Id, Group, Group Id, Class, Class Id, Unit, UnitId, Location, Name Code",
  name: "Name, Description, Name1, Search Name, Title, Text, Txt",
  group: "Group, Group Code, Class, Class Id, Category",
  currency: "Currency, Currency Code, CurrencyId, CURNCYID, Curr, Cur",
  payment_terms: "PaymTermId, Payment Terms Code, Payment Terms, Terms, Terms Code, Terms Of Payment, PYMTRMID, PmtTerms",
  tax_group: "TaxGroup, Tax Group, VAT Bus. Posting Group, VAT Group, Gen. Bus. Posting Group, TAXSCHID",
  tax_number: "Tax Registration Number, VAT Registration No., VAT Reg No, VAT Number, Tax Id, TaxId, VATNum, Tax Number, GSTIN, TXRGNNUM, Tax Exempt Number",
  address: "Address, Address 1, Address1, Street, Street Address, Addr1",
  city: "City, Town",
  postcode: "Zip, Zip Code, ZipCode, Post Code, Postal Code, Postcode",
  country: "Country, Country/Region Code, Country Region Id, CountryRegionId, Country Code, Country Region",
  phone: "Phone, Phone No., Phone Number, Telephone, Tel, Phone 1, PHNUMBR1",
  email: "E-mail, Email, Email Address, E-mail Address, Mail",
  credit_limit: "CreditMax, Credit Limit, Credit Limit (LCY), Credit Limit LCY, CRLMTAMT",
  blocked: "Blocked, Is Blocked, Inactive, On Hold, Hold, Stopped",
  dimensions: "Dimensions, Dimension, Default Dimension, Default Dimensions",
  unit: "Unit, UnitId, Unit Of Measure, Unit Of Measure Code, UOM, UofM, Base Unit Of Measure",
  warehouse: "InventLocationId, Location Code, Warehouse, Site, Location, LOCNCODE",
});

const BY_OBJECT: Partial<Record<ObjectId, Aliases>> = {
  main_accounts: A({
    number: "MainAccountId, Main Account, Account Number, AccountNum, G/L Account No., GL Account, Account, ACTNUMST, No., No",
    name: "Name, Account Name, G/L Account Name, Description, ACTDESCR",
    type: "Account Type, MainAccountType, Type, Account Category, Income/Balance, Category",
    blocked: "Blocked, Inactive, Is Blocked",
  }),
  dimension_values: A({
    dimension: "Dimension, Dimension Name, Dimension Code, Name, Segment, Segment Name, Dimension Id",
    value: "Value, Dimension Value, Dimension Value Code, Num, Code, Segment Id, Segment Value",
    name: "Name, Description, Dimension Value Name, Segment Description",
  }),
  payment_terms: A({
    code: "PaymTermId, Payment Terms Code, Code, Terms Id, PYMTRMID",
    name: "Description, Name, Txt, DSCRIPTN",
    days: "NumOfDays, Due Date Calculation Days, Days, Net Days, Due Days",
    months: "NumOfMonths, Months",
    end_of_month: "End Of Month, EOM, From End Of Month, Month End",
  }),
  customer_groups: A({
    code: "CustGroup, Customer Group, Customer Group Id, Customer Group Code, Customer Posting Group, Customer Class, CUSTCLAS, Code, Group",
    name: "Description, Name, Txt, Group Name",
  }),
  vendor_groups: A({
    code: "VendGroup, Vendor Group, Vendor Group Id, Vendor Group Code, Vendor Posting Group, Vendor Class, VNDCLSID, Code, Group",
    name: "Description, Name, Txt, Group Name",
  }),
  item_groups: A({
    code: "ItemGroupId, Item Group, Item Group Id, Item Group Code, Inventory Posting Group, Item Category Code, Item Class, ITMCLSCD, Code, Group",
    name: "Description, Name, Txt, Group Name",
  }),
  customers: A({
    number: "AccountNum, CustAccount, Customer Account, Customer No., Customer No, CustomerId, Customer Number, CUSTNMBR, No., No, Number",
    name: "Name, Customer Name, CustName, CUSTNAME, Name1, Organization Name, Organisation Name",
    group: "CustGroup, Customer Group, Customer Posting Group, Customer Class, CUSTCLAS, Class, Group",
    credit_limit: "CreditMax, Credit Limit, Credit Limit (LCY), CRLMTAMT",
  }),
  vendors: A({
    number: "AccountNum, VendAccount, Vendor Account, Vendor No., Vendor No, VendorId, VENDORID, Vendor Number, No., No, Number",
    name: "Name, Vendor Name, VendName, VENDNAME, Name1",
    group: "VendGroup, Vendor Group, Vendor Posting Group, Vendor Class, VNDCLSID, Class, Group",
  }),
  items: A({
    number: "ItemId, Item No., Item No, Item Number, ITEMNMBR, Product Number, SKU, No., No, Number",
    name: "ItemName, Item Name, Name, Description, Item Description, ITEMDESC, Product Name, SearchName",
    group: "ItemGroupId, Item Group, Item Group Code, Item Category Code, Item Class, ITMCLSCD, Category, Group",
    type: "ItemType, Item Type, Type, Product Type",
    unit: "UnitId, Base Unit Of Measure, Base Unit, Unit Of Measure, Unit, BASEUOFM, Inventory Unit, Stock Unit",
    sales_price: "SalesPrice, Sales Price, Unit Price, Price, List Price, Selling Price",
    cost_price: "CostPrice, Cost Price, Unit Cost, Standard Cost, Current Cost, CURRCOST, Cost",
    tax_group: "TaxItemGroup, Tax Item Group, Item Tax Group, VAT Prod. Posting Group, VAT Product Posting Group, ITMTSHID",
    net_weight: "NetWeight, Net Weight, Weight, Unit Weight, ITEMSHWT",
    barcode: "Barcode, Item Barcode, Bar Code, GTIN, EAN, UPC, ItemBarCode",
  }),
  bank_accounts: A({
    code: "AccountID, Bank Account Id, Bank Account No., Bank Account, Code, CHEKBKID, Checkbook Id, Bank",
    name: "Name, Bank Name, Description, DSCRIPTN",
    bank_number: "AccountNum, Bank Account Number, Bank Account No., Account Number, Account No., BNKACTNM",
    iban: "IBAN, IBAN Code",
    swift: "SWIFT, SWIFT Code, SWIFTNo, BIC, SWIFT No.",
    account: "LedgerAccount, Ledger Account, G/L Account, GL Account, MainAccount, Bank Account Posting Group, Account",
  }),
  sales_orders: A({
    number: "SalesId, Sales Order, Sales Order No., Order No., Order Number, SOPNUMBE, Number, No., No",
    party: "CustAccount, Order Account, Customer Account, Customer No., Sell-to Customer No., CUSTNMBR, Customer",
    order_date: "Order Date, CreatedDate, Document Date, Date, DOCDATE, SalesDate",
    delivery_date: "DeliveryDate, Delivery Date, Requested Delivery Date, Requested Ship Date, Shipment Date, REQSHIPDATE",
    reference: "CustomerRef, Customer Reference, Your Reference, External Document No., CSTPONBR, PurchOrderFormNum, Customer PO",
  }),
  sales_order_lines: A({
    order: "SalesId, Sales Order, Sales Order No., Document No., Order No., Order Number, SOPNUMBE, Order",
    line: "LineNum, Line No., Line No, Line Number, LNITMSEQ, Line",
    item: "ItemId, Item No., Item No, Item Number, ITEMNMBR, No., No, Item",
    description: "Name, Description, Item Description, ITEMDESC, Text",
    quantity: "RemainSalesPhysical, Outstanding Quantity, Open Quantity, Remaining Quantity, Qty Remaining, QTYREMAI, Quantity, Qty",
    unit: "SalesUnit, Unit Of Measure Code, Unit Of Measure, UOFM, Unit",
    price: "SalesPrice, Unit Price, Price, UNITPRCE",
    discount_pct: "LinePercent, Line Discount %, Line Discount Pct, Discount %, Discount, Disc %",
  }),
  purchase_orders: A({
    number: "PurchId, Purchase Order, Purchase Order No., Order No., Order Number, PONUMBER, Number, No., No",
    party: "OrderAccount, Vendor Account, VendAccount, Vendor No., Buy-from Vendor No., VENDORID, Vendor",
    order_date: "Order Date, CreatedDate, Document Date, Date, DOCDATE, PurchDate",
    delivery_date: "DeliveryDate, Delivery Date, Requested Receipt Date, Expected Receipt Date, Promised Receipt Date, REQDATE",
    reference: "VendorRef, Vendor Reference, Vendor Order No., Your Reference, External Document No.",
  }),
  purchase_order_lines: A({
    order: "PurchId, Purchase Order, Purchase Order No., Document No., Order No., Order Number, PONUMBER, Order",
    line: "LineNum, Line No., Line No, Line Number, ORD, Line",
    item: "ItemId, Item No., Item No, Item Number, ITEMNMBR, No., No, Item",
    description: "Name, Description, Item Description, ITEMDESC, Text",
    quantity: "RemainPurchPhysical, Outstanding Quantity, Open Quantity, Remaining Quantity, Qty Remaining, OPENQTY, Quantity, Qty",
    unit: "PurchUnit, Unit Of Measure Code, Unit Of Measure, UOFM, Unit",
    price: "PurchPrice, Direct Unit Cost, Unit Cost, Unit Price, Price, UNITCOST",
    discount_pct: "LinePercent, Line Discount %, Line Discount Pct, Discount %, Discount, Disc %",
  }),
  customer_invoices: A({
    number: "Invoice, InvoiceId, Invoice No., Invoice Number, Document No., Document Number, DOCNUMBR, Number",
    party: "AccountNum, CustAccount, Customer Account, Customer No., CUSTNMBR, Customer",
    date: "TransDate, Invoice Date, Posting Date, Document Date, DOCDATE, Date",
    due_date: "DueDate, Due Date, DUEDATE",
    description: "Txt, Description, Transaction Text, DOCDESCR, Text",
    amount: "AmountCur, Remaining Amount, Open Amount, Remaining Amount (Cur), Balance, Amount",
    amount_lcy: "AmountMST, Remaining Amt. (LCY), Remaining Amount (LCY), Open Amount LCY, Amount LCY, Amount (LCY), Balance LCY, AMOUNT_LCY",
  }),
  vendor_invoices: A({
    number: "Invoice, InvoiceId, Invoice No., Invoice Number, Document No., Document Number, Vendor Invoice No., DOCNUMBR, Number",
    party: "AccountNum, VendAccount, Vendor Account, Vendor No., VENDORID, Vendor",
    date: "TransDate, Invoice Date, Posting Date, Document Date, DOCDATE, Date",
    due_date: "DueDate, Due Date, DUEDATE",
    description: "Txt, Description, Transaction Text, TRXDSCRN, Text",
    amount: "AmountCur, Remaining Amount, Open Amount, Remaining Amount (Cur), Balance, Amount",
    amount_lcy: "AmountMST, Remaining Amt. (LCY), Remaining Amount (LCY), Open Amount LCY, Amount LCY, Amount (LCY), Balance LCY, AMOUNT_LCY",
  }),
  ledger_balances: A({
    account: "MainAccount, MainAccountId, Main Account, G/L Account No., GL Account, Account Number, AccountNum, Account No., ACTNUMST, Account",
    debit: "Debit, Debit Amount, DebitAmount, Debit Amt, AmountDebit, DEBITAMT, Debit (LCY)",
    credit: "Credit, Credit Amount, CreditAmount, Credit Amt, AmountCredit, CRDTAMNT, Credit (LCY)",
  }),
  stock_on_hand: A({
    item: "ItemId, Item No., Item No, Item Number, ITEMNMBR, Product Number, Item",
    warehouse: "InventLocationId, Location Code, Warehouse, Site, Location, LOCNCODE",
    location: "WMSLocationId, Bin Code, Bin No., Bin",
    batch: "InventBatchId, Lot No., Lot Number, Batch No., Batch, Batch Number",
    quantity: "AvailPhysical, Qty On Hand, Quantity On Hand, On Hand, QTYONHND, Inventory, Quantity, Qty",
    value: "CostAmount, Stock Value, Inventory Value, Cost Amount, Value, Amount",
  }),
  bank_balances: A({
    bank: "BankAccount, Bank Account Id, Bank Account No., Bank Account, Bank Code, CHEKBKID, Checkbook Id, Bank",
    amount: "Balance, Amount, Bank Balance, Balance (Cur)",
    amount_lcy: "Balance LCY, Balance (LCY), Balance MST, Amount LCY, Amount (LCY), Balance In Company Currency",
  }),
  ledger_history: A({
    period: "Period, Month, Period Start, Period Date, Posting Month, Starting Date",
    account: "MainAccount, MainAccountId, Main Account, G/L Account No., GL Account, Account Number, AccountNum, Account No., ACTNUMST, Account",
    debit: "Debit, Debit Amount, DebitAmount, Debit Amt, AmountDebit, DEBITAMT, Debit (LCY)",
    credit: "Credit, Credit Amount, CreditAmount, Credit Amt, AmountCredit, CRDTAMNT, Credit (LCY)",
  }),
};

/** How a column is recognised, best first. Lower is better. */
// The record's own name in its source system beats our label: a D365 customer export has a "Customer account" column AND an unrelated
// "Number" and "Name" (the party's), so the label "Number" must not win there.
const PREFERRED: Partial<Record<ObjectId, Aliases>> = {
  customers: A({ number: "Customer account, CustAccount, AccountNum, Customer No., CUSTNMBR", name: "Organization name, Organisation name, Customer name, CustName, CUSTNAME" }),
  vendors: A({ number: "Vendor account, VendAccount, Vendor No., VENDORID", name: "Organization name, Organisation name, Vendor name, VendName, VENDNAME" }),
  items: A({ number: "Item number, ItemId, Item No., ITEMNMBR", name: "Product name, Item name, ItemName" }),
};
const PREFER = -1, LABEL = 0, ID = 1, OBJECT_ALIAS = 2, GENERIC_ALIAS = 3, NONE = 99;

/**
 * For each field of the object, the heading of the file that is meant for it, or null. A heading belongs to one field only: the best match wins, and for equal
 * matches the field that comes first in the object. Headings marked with a star (the template marks required fields) match like the plain label.
 */
export function matchColumns(object: ObjectId, columns: string[]): Record<string, string | null> {
  const def = OBJECT_BY_ID[object];
  const result: Record<string, string | null> = Object.fromEntries(def.fields.map((f) => [f.id, null]));
  const heads = columns.map((c) => ({ column: c, key: norm(c) })).filter((h) => h.key !== "");
  const own = BY_OBJECT[object] ?? {};
  const cands: { field: string; column: string; score: number; order: number }[] = [];
  def.fields.forEach((f, order) => {
    const ownAlias = own[f.id] ?? [];
    const preferred = PREFERRED[object]?.[f.id] ?? [];
    const genAlias = GENERIC[f.id] ?? [];
    for (const h of heads) {
      const score = preferred.includes(h.key) ? PREFER : h.key === norm(f.label) ? LABEL : h.key === norm(f.id) ? ID : ownAlias.includes(h.key) ? OBJECT_ALIAS : genAlias.includes(h.key) ? GENERIC_ALIAS : NONE;
      if (score !== NONE) cands.push({ field: f.id, column: h.column, score, order });
    }
  });
  cands.sort((a, b) => a.score - b.score || a.order - b.order);
  const usedColumns = new Set<string>();
  for (const c of cands) {
    if (result[c.field] !== null || usedColumns.has(c.column)) continue;
    result[c.field] = c.column;
    usedColumns.add(c.column);
  }
  return result;
}
