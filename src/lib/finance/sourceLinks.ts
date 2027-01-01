import { ROUTES } from "@/lib/constants";

// Drill-down from an entry to the document that made it (design 14.3). A source without a screen links nowhere.
export const SOURCE_LABEL: Record<string, string> = {
  journal: "Journal", invoice: "Invoice", payment: "Payment", allocation: "Allocation", supplier_bill: "Supplier bill",
  stock_document: "Stock document", retention: "Retention", vat_return: "VAT return", opening: "Opening balance",
};

export function sourceHref(sourceType: string, sourceId: string | null): string | null {
  if (!sourceId) return null;
  switch (sourceType) {
    case "journal": return ROUTES.financeJournal(sourceId);
    case "invoice": return ROUTES.invoice(sourceId);
    case "payment": return ROUTES.financePayment(sourceId);
    case "supplier_bill": return ROUTES.supplierBill(sourceId);
    default: return null;
  }
}
