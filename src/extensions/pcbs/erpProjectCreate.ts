import type { ProjectCreateOverride } from "@/lib/contractProjects/d365Create";

// PCBS: the company's own values for a project made from BPMSquare, read from its real projects in Dynamics 365 UAT on 2026-12-16 (all 118 projects are
// group "Contracts", type FixedPrice, calendar Std; new customers are group General, tax 15%VATCUST).
export const PCBS_PROJECT_CREATE: ProjectCreateOverride = {
  customer: { CustomerGroupId: "General", SalesTaxGroup: "15%VATCUST" },
  project: { ProjectGroup: "Contracts", ProjectType: "FixedPrice", Calendar: "Std", SalesTaxGroup: "15%VATCUST" },
};
