import "server-only";
import { readAllPages } from "@/lib/pagedRead";
import type { TenderDealRequest } from "@/lib/tender/dealAccess";
import type { BidPerson } from "./types";

// Who work on a bid can be given to: the members of THIS workspace, each with the department of their employee record, and whether they
// are on this deal (owner or team). The departments offered are those of the active employees.

type MemberRow = { user_id: string; display_name: string | null; employee_id: string | null };
type EmployeeRow = { id: string; first_name: string | null; last_name: string | null; department: string | null; status: string | null };

export async function loadPeople(req: TenderDealRequest): Promise<{ people: BidPerson[]; departments: string[] }> {
  const { admin, tenantId, opp } = req;
  const [members, employees] = await Promise.all([
    readAllPages<MemberRow>((lo, hi) => admin.from("tenant_users").select("user_id, display_name, employee_id").eq("tenant_id", tenantId).order("user_id", { ascending: true }).range(lo, hi)),
    readAllPages<EmployeeRow>((lo, hi) => admin.from("employees").select("id, first_name, last_name, department, status").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
  ]);
  const byId = new Map((employees.data ?? []).map((e) => [e.id, e]));
  const team = new Set([opp.owner_id, ...(opp.team ?? []).map((t: { user_id: string }) => t.user_id)].filter(Boolean));

  const people = await Promise.all((members.data ?? []).map(async (m): Promise<BidPerson> => {
    const emp = m.employee_id ? byId.get(m.employee_id) : undefined;
    const label = m.display_name?.trim();
    let name = `${emp?.first_name ?? ""} ${emp?.last_name ?? ""}`.trim() || (label && !label.includes("@") ? label : "");
    if (!name) {
      const { data } = await admin.auth.admin.getUserById(m.user_id);
      name = (data?.user?.user_metadata?.full_name as string | undefined)?.trim() || data?.user?.email?.split("@")[0] || "Colleague";
    }
    return { user_id: m.user_id, name, department: emp?.department?.trim() || null, on_team: team.has(m.user_id) };
  }));

  const departments = new Map<string, string>();
  for (const e of employees.data ?? []) {
    const d = e.department?.trim();
    if (d && e.status === "active" && !departments.has(d.toLowerCase())) departments.set(d.toLowerCase(), d);
  }
  return { people: people.sort((a, b) => a.name.localeCompare(b.name)), departments: [...departments.values()].sort((a, b) => a.localeCompare(b)) };
}
