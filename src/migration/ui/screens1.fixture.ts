// Sample data for the tests of the list, project, overview, companies and panel screens.
import type { CompanyMap, ObjectView, ProjectListItem, ProjectView, RunView } from "../contract";

const obj = (p: Partial<ObjectView>): ObjectView => ({ id: "vendors", label: "Vendors", group: "master", included: true, total: 1126, ready: 1112, waiting: 14, loaded: 0, failed: 0, supported: true, ...p });
export const co = (p: Partial<CompanyMap>): CompanyMap => ({
  old_code: "NOR", old_name: "Al Noor Trading Co.", old_currency: "SAR", mode: "change", new_code: "ANT1", new_name: "Al Noor Trading Co.", new_currency: "SAR", key_prefix: "", restart_numbers: true, ...p,
});
export const companies: CompanyMap[] = [
  co({}),
  co({ old_code: "NOI", old_name: "Al Noor Industries", mode: "as_is", new_code: "NOI", new_name: "Al Noor Industries" }),
  co({ old_code: "NJD", old_name: "Al Noor Jeddah branch", mode: "merge", key_prefix: "J-" }),
  co({ old_code: "TST", old_name: "Test company", mode: "skip", new_code: "", new_name: "", new_currency: null }),
];
export const run = (p: Partial<RunView>): RunView => ({
  id: "run-1", no: 1, kind: "test", status: "gaps", tag: "MIG1T1", started_at: "2026-12-09T21:40:00.000Z", finished_at: "2026-12-09T22:18:00.000Z", loaded: 35262, failed: 497, message: null, ...p,
});

export function sampleView(p: Partial<ProjectView> = {}): ProjectView {
  return {
    project: {
      id: "p1", ref: "MIG-0001", name: "Al Noor Group to D365", kind: "full", source_type: "ax2012", target_type: "fo", access: "bridge", stage: "testing", cutover: "2026-12-31",
      options: {}, signed_off_by: null, signed_off_at: null, signed_off_run: null, created_by: "u1", created_at: "2026-12-01T08:00:00.000Z", updated_at: "2026-12-14T08:00:00.000Z",
    },
    systems: [
      { role: "source", product: "ax2012", config: {}, has_secret: false, status: "new", message: null },
      { role: "target_test", product: "fo", config: { url: "https://alnoor-test.sandbox.operations.dynamics.com", directory_id: "dir-1", client_id: "app-1" }, has_secret: true, status: "ok", message: null },
    ],
    bridge: { connected: true, last_seen_at: "2026-12-14T08:00:00.000Z", machine: "SQLSRV01", version: "1.0.0" },
    companies,
    objects: [
      obj({ id: "main_accounts", label: "Chart of accounts", group: "setup", total: 412, ready: 412, waiting: 0 }),
      obj({}),
      obj({ id: "items", label: "Items", total: 18940, ready: 18878, waiting: 62 }),
      obj({ id: "customer_invoices", label: "Customer invoices", group: "documents", total: 1872, ready: 1872, waiting: 0 }),
      obj({ id: "ledger_balances", label: "Ledger balances", group: "balances", total: 1238, ready: 1238, waiting: 0 }),
      obj({ id: "ledger_history", label: "Ledger history", group: "balances", included: false, total: 0, ready: 0, waiting: 0 }),
    ],
    waiting: [
      { list: "tax_group", object: "vendors", field: "tax_group", value: "VAT-OLD", label: "Tax group VAT-OLD", count: 19 },
      { list: "unit", object: "items", field: "unit", value: "NOS.", label: "Unit NOS.", count: 93 },
    ],
    steps: [
      { id: "read", label: "Read", state: "done" }, { id: "change", label: "Change", state: "current" }, { id: "test", label: "Test load", state: "todo" },
      { id: "totals", label: "Totals", state: "todo" }, { id: "live", label: "Live", state: "todo" },
    ],
    next: { title: "76 records are waiting", text: "Give the old values a new value.", button: "Fix now", action: "object:vendors:values" },
    runs: [run({})],
    activity: null,
    warnings: [],
    problem: null,
    ...p,
  };
}
export const withStage = (v: ProjectView, stage: ProjectView["project"]["stage"]): ProjectView => ({ ...v, project: { ...v.project, stage } });

export const sampleList: ProjectListItem[] = [
  { id: "p1", ref: "MIG-0001", name: "Al Noor Group to D365", kind: "full", source_type: "ax2012", target_type: "fo", stage: "testing", created_at: "2026-12-01T08:00:00.000Z", total: 35759, ready: 35683 },
  { id: "p2", ref: "MIG-0002", name: "Copy ANT1 to ANT2", kind: "copy", source_type: "fo", target_type: "fo", stage: "live", created_at: "2026-12-10T08:00:00.000Z", total: 5118, ready: 5118 },
];
