import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadExtension } from "@/extensions/registry";
import { logChange } from "@/lib/changeLog";
import { odataString, scopedExternalId, splitExternalId } from "@/lib/connectors/d365/mapping";
import { CONNECTOR_ID, clientFor, loadD365 } from "@/lib/connectors/d365/server";
import { plainError, readItemPushSettings } from "@/lib/connectors/d365/itemPush/server";
import type { D365Client } from "@/lib/connectors/d365/odata";
import { loadProposalsOf } from "@/lib/drawings/proposalStore";
import { flagOn } from "@/lib/middleware/ops";
import { recordMessage } from "@/lib/middleware/messages";
import { SAFE_PROJECT_ID } from "@/lib/erpInsights/pure";
import { cleanNo, createBody, foDate, fundingNo, nameOf, resolveProjectCreate, STEP_LABEL, suggestNo, type CreateKey, type CreatePlan, type CreateStep, type CreateVars, type ProjectCreateConfig } from "./d365Create";
import { loadFlowDrawings } from "./flowServer";
import type { ProjectCtx } from "./server";
import type { ProjectRow } from "./types";

// "Create in D365": the customer, the project contract, its customer (funding source) and the project, each looked up first, so a second press after
// a failure goes on where it stopped and nothing is made twice. Whatever F&O already holds is left exactly as it is. The project's number is stored as
// erp_id only after F&O holds the project. Every query on BPMSquare data names the tenant.

type Fail = { ok: false; status: number; error: string; steps?: CreateStep[] };
const fail = (status: number, error: string, steps?: CreateStep[]): Fail => ({ ok: false, status, error, ...(steps ? { steps } : {}) });
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
type Http = Pick<D365Client, "get" | "create">;

async function setup(admin: SupabaseClient, tenantId: string) {
  const { data } = await admin.from("tenants").select("slug, is_demo").eq("id", tenantId).maybeSingle();
  const t = data as { slug: string | null; is_demo: boolean | null } | null;
  if (!t) return { ok: false as const, reason: "Workspace not found." };
  const conf: ProjectCreateConfig | null = resolveProjectCreate((await loadExtension(t.slug)).erpProjectCreateDefaults?.() ?? null);
  if (!conf) return { ok: false as const, reason: "Creating a project is not set up for this workspace." };
  if (t.is_demo === true) return { ok: false as const, reason: "This is a demo workspace: nothing is sent to the ERP." };
  const loaded = await loadD365(admin, tenantId);
  if (!loaded || loaded.cfg.product !== "fo" || !loaded.cfg.company) return { ok: false as const, reason: "Dynamics 365 Finance and Operations is not connected." };
  const settings = await readItemPushSettings(admin, tenantId);
  if (!settings.ok) return { ok: false as const, reason: settings.headline };
  return { ok: true as const, conf, cfg: loaded.cfg, creds: loaded.creds, area: loaded.cfg.company.toLowerCase(), prefix: settings.prefix };
}

/** The customer of the project: its name, and its F&O number when the account came from (or was linked to) F&O in this company. */
async function customerOf(admin: SupabaseClient, tenantId: string, accountId: string | null, area: string): Promise<{ id: string; name: string; no: string | null } | null> {
  if (!accountId) return null;
  const { data } = await admin.from("accounts").select("id, name").eq("id", accountId).eq("tenant_id", tenantId).maybeSingle();
  const a = data as { id: string; name: string } | null;
  if (!a) return null;
  const { data: links } = await admin.from("connector_links").select("external_id, external_key").eq("tenant_id", tenantId).eq("connector_id", CONNECTOR_ID).eq("entity", "customers").eq("object_id", a.id).limit(20);
  for (const l of (links ?? []) as { external_id: string; external_key: string | null }[]) {
    const x = splitExternalId(l.external_id);
    if (x.area === null || x.area === area) return { id: a.id, name: a.name, no: str(l.external_key) || x.id };
  }
  return { id: a.id, name: a.name, no: null };
}

/** The customer's own purchase order number on the won deal: F&O users name the contract after it. */
async function customerPo(admin: SupabaseClient, tenantId: string, dealId: string | null): Promise<string | null> {
  if (!dealId) return null;
  const { data } = await admin.from("customer_pos").select("po_number").eq("tenant_id", tenantId).eq("opportunity_id", dealId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return (data as { po_number: string } | null)?.po_number ?? null;
}

export async function createPlan(req: ProjectCtx, project: ProjectRow): Promise<CreatePlan> {
  const { admin, tenantId } = req;
  const base: CreatePlan = { available: false, project_no: "", contract_no: "", project_name: project.name, customer: null, company: null, environment: null, drawings: [], canSendDrawings: false };
  const s = await setup(admin, tenantId);
  if (!s.ok) return { ...base, reason: s.reason };
  const [customer, po, drawings, mw] = await Promise.all([
    customerOf(admin, tenantId, project.account_id, s.area), customerPo(admin, tenantId, project.source_opportunity_id),
    loadFlowDrawings(admin, tenantId, { projectId: project.id }, req.userId), flagOn(admin, tenantId),
  ]);
  const proposals = await loadProposalsOf(admin, tenantId, drawings.map((d) => d.id));
  const projectNo = suggestNo(project.ref, s.prefix) ?? "";
  return {
    available: true, project_no: projectNo, contract_no: suggestNo(po, s.prefix) ?? projectNo, project_name: nameOf(project.name, s.prefix),
    customer: customer ? { name: customer.name, no: customer.no } : null, company: s.cfg.company ?? null, environment: s.prefix ? "sandbox" : "production",
    drawings: drawings.map((d) => ({ id: d.id, revisionId: d.revisionId, no: d.no, state: d.fo !== "none" ? "in_d365" as const : proposals.find((p) => p.revision_id === d.revisionId)?.proposal.accepted ? "ready" as const : "not_ready" as const })),
    canSendDrawings: req.role === "admin" && mw,
  };
}

export async function createD365Project(
  req: ProjectCtx, project: ProjectRow, input: { project_no?: unknown; contract_no?: unknown }, actor: { id: string; email: string | null }, http?: Http,
): Promise<{ ok: true; erp_id: string; steps: CreateStep[] } | Fail> {
  const { admin, supabase, tenantId } = req;
  if (project.erp_id) return fail(409, `This project is already linked to ${project.erp_id}.`);
  if (project.status === "closed") return fail(409, "This project is closed.");
  const s = await setup(admin, tenantId);
  if (!s.ok) return fail(409, s.reason);
  const no = cleanNo(input.project_no, s.prefix, "project number");
  if (!no.ok) return fail(422, no.error);
  if (!SAFE_PROJECT_ID.test(no.value)) return fail(422, "That is not a valid project number.");
  const contract = cleanNo(input.contract_no, s.prefix, "contract number");
  if (!contract.ok) return fail(422, contract.error);
  const customer = await customerOf(admin, tenantId, project.account_id, s.area);
  if (!customer) return fail(409, "The project has no account. D365 needs a customer.");
  const { data: taken } = await admin.from("contract_projects").select("ref, name").eq("tenant_id", tenantId).eq("erp_id", no.value).neq("id", project.id).limit(1).maybeSingle();
  if (taken) return fail(409, `${no.value} is already linked to ${(taken as { ref: string | null; name: string }).ref ?? (taken as { name: string }).name}.`);

  const v: CreateVars = {
    customer_name: customer.no ? customer.name : nameOf(customer.name, s.prefix), customer_no: customer.no, contract_no: contract.value, project_no: no.value,
    project_name: nameOf(project.name, s.prefix), currency: project.currency?.trim() || "SAR", start: foDate(project.planned_start, new Date().toISOString()),
  };
  const E = s.conf.entities;
  const steps: CreateStep[] = [];
  const startedMs = Date.now();
  let at: CreateKey = "customer";
  let value = v.customer_name;
  const done = (status: "created" | "exists", shown: string) => { steps.push({ key: at, label: STEP_LABEL[at], value: shown, status }); };
  const note = (error: string | null) => recordMessage(admin, {
    tenantId, direction: "out", channel: "connector", connectorId: CONNECTOR_ID, entity: "project_create", objectType: "contract_projects", objectId: project.id, refLabel: `${project.ref ?? project.name} project`,
    status: error ? "failed" : "ok", error, durationMs: Date.now() - startedMs,
    summary: { kind: "project_create", headline: error ? `${STEP_LABEL[at]} was not created.` : `Project ${no.value} created in D365.`, ...(error ? { fix: error } : { erp_number: no.value }), prefix: s.prefix, steps: steps.map((x) => ({ step: x.label, key: x.value, status: x.status })) },
  });

  try {
    const client: Http = http ?? (await clientFor(admin, tenantId, s.cfg, s.creds, Date.now() + 100_000));
    const find = async (key: CreateKey, where: Record<string, string>, select: string[]): Promise<Record<string, unknown> | null> => {
      const filter = [`dataAreaId eq ${odataString(s.area)}`, ...Object.entries(where).map(([f, x]) => `${f} eq ${odataString(x)}`)].join(" and ");
      return ((await client.get(E[key].entity_set, { $select: select.join(","), $filter: filter, $top: "1", "cross-company": "true" })) as { value?: Record<string, unknown>[] }).value?.[0] ?? null;
    };

    // 1. The customer: the linked one, else one of exactly that name, else a new one.
    if (v.customer_no) {
      if (!(await find("customer", { CustomerAccount: v.customer_no }, ["CustomerAccount"]))) throw new Error(`D365 has no customer ${v.customer_no}.`);
      done("exists", `${v.customer_no} ${customer.name}`);
    } else {
      const same = await find("customer", { OrganizationName: v.customer_name }, ["CustomerAccount"]);
      if (same) v.customer_no = str(same.CustomerAccount);
      else v.customer_no = str((await client.create(E.customer.entity_set, createBody(s.conf, "customer", v, s.area))).row.CustomerAccount);
      if (!v.customer_no) throw new Error("D365 gave no customer number.");
      done(same ? "exists" : "created", `${v.customer_no} ${v.customer_name}`);
      // Linked only when the name is the real one: on a sandbox the next customer pull would write the test name over the account's.
      if (!s.prefix) await admin.from("connector_links").insert({
        tenant_id: tenantId, connector_id: CONNECTOR_ID, entity: "customers", object_type: "accounts", object_id: customer.id, external_id: scopedExternalId("fo", s.area, v.customer_no), external_key: v.customer_no, direction: "push", synced_at: new Date().toISOString(),
      });
    }

    // 2 and 3. The contract and its customer. A contract that is there must be this customer's.
    at = "contract"; value = contract.value;
    const haveContract = await find("contract", { ProjectContractID: contract.value }, ["ProjectContractID"]);
    if (!haveContract) await client.create(E.contract.entity_set, createBody(s.conf, "contract", v, s.area));
    const funding = await find("funding", { ProjectContractID: contract.value }, ["FundingSourceId", "CustomerOrOrganization"]);
    if (haveContract && funding && str(funding.CustomerOrOrganization) !== v.customer_no) throw new Error(`Contract ${contract.value} belongs to another customer in D365. Enter another contract number.`);
    done(haveContract ? "exists" : "created", contract.value);
    at = "funding"; value = fundingNo(v.customer_name);
    if (!funding) await client.create(E.funding.entity_set, createBody(s.conf, "funding", v, s.area));
    done(funding ? "exists" : "created", `${v.customer_no}`);

    // 4. The project. The same number on the same contract is the one an earlier press made.
    at = "project"; value = no.value;
    const haveProject = await find("project", { ProjectID: no.value }, ["ProjectID", "ProjectContractID", "CustomerAccount"]);
    if (haveProject && (str(haveProject.ProjectContractID) !== contract.value || str(haveProject.CustomerAccount) !== v.customer_no)) throw new Error(`D365 already has a project ${no.value}. Enter another number, or link it.`);
    if (!haveProject) await client.create(E.project.entity_set, createBody(s.conf, "project", v, s.area));
    done(haveProject ? "exists" : "created", no.value);
  } catch (e) {
    const message = plainError(e);
    steps.push({ key: at, label: STEP_LABEL[at], value, status: "failed", message });
    await note(message);
    return fail(502, `${STEP_LABEL[at]}: ${message}`, steps);
  }

  const { error } = await admin.from("contract_projects").update({ erp_id: no.value, erp_system: "dynamics365", updated_at: new Date().toISOString() }).eq("id", project.id).eq("tenant_id", tenantId);
  await note(error ? "The project is in D365 but could not be linked here. Press Create again." : null);
  if (error) return fail(500, "The project is in D365 but could not be linked here. Press Create again.", steps);
  await logChange(supabase, {
    tenantId, objectType: "contract_projects", objectId: project.id, objectLabel: `${project.ref ?? ""} ${project.name}`.trim(), action: "update", actorId: actor.id, actorEmail: actor.email,
    changes: [{ field: "Created in Dynamics 365", from: null, to: `${no.value} (contract ${contract.value}, customer ${v.customer_no})` }],
  });
  return { ok: true, erp_id: no.value, steps };
}
