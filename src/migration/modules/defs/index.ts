import { MODULE_IDS, type ModuleDef, type ModuleId } from "../types";
import { AR_MODULE } from "./ar";
import { GL_MODULE } from "./gl";
import { PMA_MODULE } from "./pma";

// Every module of the cockpit. A module that is not built yet is listed with its place in a typical requirements document, so the screen can say
// "not built yet" instead of hiding it. Adding a module: a file in this folder and one line here.
const planned = (id: ModuleId, label: string, frd: string, find: string): ModuleDef => ({ id, label, frd, find, available: false, targets: ["fo"], prereqs: [], questions: [], steps: [], coverage: [], sequences: [] });

export const MODULES: readonly ModuleDef[] = [
  GL_MODULE,
  planned("inv", "Products and warehouses", "", "inventory, product categories, sites, warehouses, locations, item groups, item model groups, units"),
  planned("hr", "Human resources", "", "human resources, departments, jobs, positions, workers, employments"),
  planned("fa", "Fixed assets", "4", "fixed assets, depreciation, asset groups"),
  planned("ap", "Accounts payable", "5", "accounts payable, vendors, vendor invoices, payments"),
  AR_MODULE,
  PMA_MODULE,
  planned("cash", "Cash and bank", "7", "cash and bank, bank accounts, reconciliation, cheques"),
  planned("budget", "Budgeting", "8", "budgeting, budget control, budget register entries"),
  planned("wf", "Workflows and approvals", "", "workflows, approvals, approval workflow, approvers, work item queues"),
];
export const MODULE_BY_ID: Record<ModuleId, ModuleDef> = Object.fromEntries(MODULES.map((m) => [m.id, m])) as Record<ModuleId, ModuleDef>;
export const isModuleId = (v: unknown): v is ModuleId => typeof v === "string" && (MODULE_IDS as readonly string[]).includes(v);
