import { renderBody, type Body } from "@/lib/connectors/d365/itemPush/bodies";
import type { ItemPushEntity } from "@/lib/connectors/d365/itemPush/types";

// Creating a contract project in Dynamics 365 Finance & Operations: the pure half (what is sent, how the numbers are made). F&O holds a project as
// a chain: a customer, a project contract, the contract's funding source (the customer), the project itself. F&O adds the first activity by itself.
// Entity sets and fields were proven with ZZ- records on UAT 2026-12-16: the stage can only be given while creating (it cannot be changed later over
// OData), and a project left in "Created" takes no item requirement. A company's own values (project group, tax group, customer group ...) are not
// here: they come from the tenant's extension, and without them creating is not offered.

export type CreateKey = "customer" | "contract" | "funding" | "project";
export type ProjectCreateConfig = { entities: Record<CreateKey, ItemPushEntity> };
/** What an extension states: only its own field values, merged over the generic maps below. */
export type ProjectCreateOverride = Partial<Record<CreateKey, Record<string, string>>>;

const GENERIC: Record<CreateKey, ItemPushEntity> = {
  // The customer number is never sent: F&O's own number sequence gives it.
  customer: { entity_set: "CustomersV3", field_map: { OrganizationName: "{customer_name}", PartyType: "Organization", SalesCurrencyCode: "{currency}" } },
  contract: { entity_set: "ProjectContracts", field_map: { ProjectContractID: "{contract_no}", Name: "{project_name}", SalesCurrency: "{currency}" } },
  funding: { entity_set: "ProjectFundingSources", field_map: { ProjectContractID: "{contract_no}", FundingSourceId: "{funding_no}", FundingType: "Customer", CustomerOrOrganization: "{customer_no}" } },
  project: {
    entity_set: "Projects",
    field_map: {
      ProjectID: "{project_no}", ProjectName: "{project_name}", ProjectContractID: "{contract_no}", CustomerAccount: "{customer_no}",
      StartDate1: "{start}", ProjectedStartDate: "{start}", ProjectStage: "InProcess",
    },
  },
};

export function resolveProjectCreate(own: ProjectCreateOverride | null | undefined): ProjectCreateConfig | null {
  if (!own) return null;
  const entities = {} as Record<CreateKey, ItemPushEntity>;
  for (const k of Object.keys(GENERIC) as CreateKey[]) entities[k] = { entity_set: GENERIC[k].entity_set, field_map: { ...GENERIC[k].field_map, ...own[k] } };
  return { entities };
}

/** F&O cuts these silently, so a longer value would not be found again: numbers hold 20 characters, names 60. */
export const NO_LEN = 20;
export const NAME_LEN = 60;
const NO_RE = /^[A-Za-z0-9][A-Za-z0-9._/ -]{0,19}$/;

const withPrefix = (v: string, prefix: string): string => (prefix && !v.toUpperCase().startsWith(prefix.toUpperCase()) ? `${prefix}${v}` : v);

/** A number a person typed (or the suggestion), behind the test prefix of a sandbox. */
export function cleanNo(raw: unknown, prefix: string, label: string): { ok: true; value: string } | { ok: false; error: string } {
  const typed = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!typed) return { ok: false, error: `Enter the ${label}.` };
  const value = withPrefix(typed, prefix);
  if (value.length > NO_LEN) return { ok: false, error: `The ${label} has ${value.length} characters. D365 takes ${NO_LEN}.` };
  if (!NO_RE.test(value)) return { ok: false, error: `The ${label} uses letters, digits, spaces and . _ / - only.` };
  return { ok: true, value };
}

/** A number suggested from text that may hold anything (a customer's PO number): what fits, or null. */
export function suggestNo(raw: string | null | undefined, prefix: string): string | null {
  const v = withPrefix((raw ?? "").replace(/[^A-Za-z0-9._/ -]+/g, " ").replace(/\s+/g, " ").trim().replace(/^[._/ -]+/, ""), prefix);
  return v && v !== prefix && v.length <= NO_LEN && NO_RE.test(v) ? v : null;
}

export const nameOf = (raw: string, prefix: string): string => withPrefix(raw.replace(/\s+/g, " ").trim(), prefix ? `${prefix.replace(/-$/, "")} ` : "").slice(0, NAME_LEN).trim();
/** The funding source is named after the customer, as F&O users do by hand. */
export const fundingNo = (customerName: string): string => customerName.replace(/\s+/g, " ").trim().slice(0, NO_LEN).trim();

export type CreateVars = { customer_name: string; customer_no?: string | null; contract_no: string; project_no: string; project_name: string; currency: string; start: string };

export function createBody(cfg: ProjectCreateConfig, key: CreateKey, v: CreateVars, area: string): Body {
  return renderBody(cfg.entities[key], { ...v, funding_no: fundingNo(v.customer_name) }, area);
}

/** F&O keeps a date at noon, so the day is the same in every time zone. */
export const foDate = (day: string | null | undefined, today: string): string => `${/^\d{4}-\d{2}-\d{2}/.test(day ?? "") ? (day as string).slice(0, 10) : today.slice(0, 10)}T12:00:00Z`;

export type CreateStep = { key: CreateKey; label: string; value: string; status: "created" | "exists" | "failed"; message?: string };
export const STEP_LABEL: Record<CreateKey, string> = { customer: "Customer", contract: "Project contract", funding: "Contract customer", project: "Project" };

/** A drawing of the project as the panel lists it: in D365 already, ready to send, or still to be checked. */
export type PlanDrawing = { id: string; revisionId: string | null; no: string; state: "in_d365" | "ready" | "not_ready" };
export type CreatePlan = {
  available: boolean; reason?: string;
  project_no: string; contract_no: string; project_name: string;
  customer: { name: string; no: string | null } | null;
  company: string | null; environment: "sandbox" | "production" | null;
  drawings: PlanDrawing[]; canSendDrawings: boolean;
};
