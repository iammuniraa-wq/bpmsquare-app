import type { Assist, CoverageItem, EntityField, ModuleDef, PrefillRow, Question, StepDef } from "../types";
import { cov, entityStep, manualStep, type EntitySpec } from "./kit";

// Project management and accounting on Finance & Operations (docs/design/migration-pma.md). Entity names, lists, keys, scopes and required fields marked
// `verified` were READ from a live system on 2026-12-26 (docs/design/migration-d365-facts.md). The other field names and every menu path are UNVERIFIED;
// the field list read from D365 replaces the template fields, and an item whose list does not answer is set by hand.

const PMA_READ = "2026-12-26";
const t = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "text", ...o });
const n = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "number", ...o });
const d = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "date", ...o });
const desc = (name = "Description", label = "Description"): EntityField => t(name, label, { max: 60 });
const CF = (field: string): { companyField: string } => ({ companyField: field });
const words = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, ".?");

// UNVERIFIED: the field that names a workflow (only the list and its key were read).
const WORKFLOW: Assist = { read: { set: "Workflows", scope: "shared", verified: false }, check: { kind: "match", on: ["Name"] }, why: "whyWorkflow" };
const SET = "Project set-up";
const RECORDS = "Projects";
const OPENING = "Opening position";

/** An item on this floor: co unless said; a file is recognised by its name. */
const item = (part: string | undefined, o: Omit<EntitySpec, "group" | "part" | "verified"> & { verified?: boolean }): StepDef => {
  const { verified, ...rest } = o;
  return entityStep({
    group: SET, part, scope: "co", ...rest, ...(verified === false ? {} : { verified: PMA_READ }),
    signals: rest.signals ?? { names: [words(rest.label)], headings: (rest.keys?.[0] ? [rest.keys[0].toLowerCase()] : []) },
  });
};

const PRICE_AFTER = ["pma:cat", "pma:wrk", "pma:prj"];
/** A price list: its key is long and most of it may be empty (a price for everything). */
const price = (o: Pick<EntitySpec, "id" | "label" | "entity" | "set" | "alt" | "on"> & { keys: string[]; project: string; extra: EntityField[]; required?: string[] }): StepDef => {
  const { keys, project, extra, required, ...rest } = o;
  const date = keys.find((k) => /Date$/.test(k));
  return item("Prices", {
    ...rest, keys, optionalKeys: keys.filter((k) => k !== date), required,
    after: PRICE_AFTER, follows: { field: project, item: "pma:prj" }, extra,
    perCompany: keys.includes("ResourceCompanyId") ? ["ResourceCompanyId"] : undefined,
    refs: [{ field: "CategoryId", item: "pma:cat", match: "Category" }],
  });
};

const WBS_PHASES = ["Production", "Transportation", "Installation"];
const WBS_LEVELS = ["Building", "Zone", "Floor", "Element type", "Erection sequence"];
const PHASES = "Production, Transportation, Installation";
const LEVELS = "Building, Zone, Floor, Type, Sequence";
const TODAY = "As in D365 today";
const wbsRow = (when: string, name: string, i: number, level: number): PrefillRow => ({ when: { key: "wbsshape", is: when }, values: { HierarchyId: "WBS", WBSId: String(i), Name: name, Level: String(level) } });
const WBS_PREFILL: PrefillRow[] = [
  ...WBS_PHASES.map((name, i) => wbsRow(PHASES, name, i + 1, 1)),
  ...WBS_LEVELS.map((name, i) => wbsRow(LEVELS, name, i + 1, i + 1)),
];

const steps: StepDef[] = [
  { id: "q", kind: "questions", label: "Project questions", group: SET },

  item("Groups and categories", { id: "grp", label: "Project groups", entity: "ProjectGroup", alt: ["ProjGroup"], set: "ProjectGroups", keys: ["ProjectGroup"], after: ["gl:ma"], extra: [desc(), t("ProjectType", "Project type")] }),
  item("Groups and categories", { id: "catg", label: "Category groups", entity: "ProjCategoryGroup", alt: ["ProjectCategoryGroup"], set: "ProjCategoryGroups", keys: ["CategoryGroupId"], extra: [desc(), t("TransactionType", "Transaction type")] }),
  item("Groups and categories", { id: "scat", label: "Shared categories", entity: "SharedCategory", alt: ["SharedProjectCategory"], set: "SharedCategories", keys: ["CategoryId"], scope: "shared", extra: [desc("CategoryName", "Name")] }),
  item("Groups and categories", {
    id: "cat", label: "Project categories", entity: "ProjectCategoryEntity", alt: ["ProjectTransactionCategory", "ProjectCategory", "ProjCategory"], set: "ProjectCategoryEntities", keys: ["Category"], required: ["CategoryGroup"],
    after: ["pma:catg", "pma:scat", "gl:taxig"], refs: [{ field: "CategoryGroup", item: "pma:catg", match: "CategoryGroupId" }, { field: "ItemSalesTaxGroup", item: "gl:taxig", match: "TaxItemGroup" }],
    extra: [desc("CategoryName", "Name"), t("TransactionType", "Transaction type"), t("ActiveInJournals", "Active in journals"), t("ItemSalesTaxGroup", "Item sales tax group")],
  }),
  item("Groups and categories", { id: "lp", label: "Line properties (chargeable or not)", entity: "ProjectLineProperty", alt: ["ProjLineProperty"], set: "ProjectLineProperties", keys: ["LinePropertyId"], extra: [desc(), t("Chargeable", "Chargeable")], signals: { names: ["line.?propert(y|ies)"], headings: ["linepropertyid", "chargeable"] } }),
  item("Groups and categories", {
    id: "lps", label: "Line property per project or category", entity: "ProjectLinePropertySetupEntity", set: "ProjectLinePropertySetupEntities", keys: ["ProjectCode", "ProjectRelation", "CategoryCode", "CategoryRelation"], optionalKeys: ["ProjectRelation", "CategoryRelation"],
    required: ["LinePropertyId"], after: ["pma:cat", "pma:lp", "pma:prj"], refs: [{ field: "LinePropertyId", item: "pma:lp" }],
  }),
  item("Groups and categories", { id: "cal", label: "Working calendars", entity: "WorkCalendar", alt: ["WorkingTimeCalendar"], set: "WorkCalendars", keys: ["CalendarId"], extra: [desc()], signals: { names: ["work(ing)?.?(time)?.?calendars?"], headings: ["calendarid"] } }),
  item("Groups and categories", { id: "stg", label: "Project stage names", entity: "ProjectStage", set: "ProjectStages", keys: ["Language", "Status"], required: ["Stage"] }),

  item("Journals", {
    id: "jn", label: "Project journal names", entity: "ProjectJournalName", alt: ["ProjJournalName"], set: "ProjectJournalNames", keys: ["Name"], required: ["NumberSequenceCode"],
    after: ["gl:seq", "gl:jn"], perCompany: ["NumberSequenceCode"], refs: [{ field: "NumberSequenceCode", item: "gl:seq", match: "NumberSequenceCode" }], extra: [desc(), t("JournalType", "Journal type")],
    signals: { names: ["project.?journal.?names?"], headings: ["journalnameid", "journaltype", "numbersequencecode"] },
  }),
  item("Posting", {
    id: "post", label: "Ledger posting for projects", entity: "ProjectLedgerPostingDefinition", alt: ["ProjectLedgerPosting", "ProjPosting", "ProjectPostingSetup"], set: "ProjectLedgerPostingDefinitions",
    keys: ["ProjectAccountType", "ProjectId", "ProjectGroup", "CategoryId", "CategoryGroup", "TaxGroupId", "ProjectContractId", "FundingSourceId", "BorrowingLegalEntity", "LendingLegalEntity"],
    optionalKeys: ["ProjectId", "ProjectGroup", "CategoryId", "CategoryGroup", "TaxGroupId", "ProjectContractId", "FundingSourceId", "BorrowingLegalEntity", "LendingLegalEntity"],
    after: ["pma:grp", "pma:cat", "gl:ma", "pma:prj"], follows: { field: "ProjectId", item: "pma:prj" }, extra: [t("MainAccount", "Ledger account")],
    signals: { names: ["(project)?.?ledger.?posting", "project.?posting"], headings: ["projectaccounttype", "projectgroup", "mainaccount"] },
  }),

  price({ id: "hcost", label: "Hour cost prices", entity: "ProjHourCostPriceV2", alt: ["ProjectHourCostPrice", "ProjHourCostPrice"], set: "ProjHourCostPricesV2", on: "hours", project: "ProjectId",
    keys: ["ProjectId", "CategoryId", "TransDate", "ResourceId", "ResourceCompanyId", "ResourceCategoryId", "CustomerAccount", "PriceGroupId", "ProjectContractId"], extra: [n("CostPrice", "Cost price")] }),
  price({ id: "hsales", label: "Hour sales prices", entity: "ProjHourSalesPriceV2", alt: ["ProjectHourSalesPrice", "ProjHourSalesPrice"], set: "ProjHourSalesPricesV2", on: "hours", project: "ProjectId",
    keys: ["ProjectId", "PriceGroup", "ResourceCategoryId", "TransDate", "CurrencyId", "CustomerAccount", "ProjectContractId", "ResourceId", "ResourceCompanyId", "CategoryId"], extra: [n("SalesPrice", "Sales price")] }),
  price({ id: "xcost", label: "Expense cost prices", entity: "ProjCostPriceExpense", set: "ProjCostPriceExpenses", project: "ProjId",
    keys: ["ProjId", "ResourceId", "CategoryId", "TransactionDate", "CustomerAccount", "ProjectContractId"], extra: [n("CostPrice", "Cost price")] }),
  price({ id: "xsales", label: "Expense sales prices", entity: "ProjCostSalesPrice", set: "ProjCostSalesPrices", project: "ProjectId",
    keys: ["ProjectId", "PriceGroup", "CategoryId", "CustomerAccount", "ProjectContractId", "TransactionDate", "ResourceId"], required: ["CurrencyId"], extra: [n("SalesPrice", "Sales price")] }),

  item("Revenue recognition", { id: "ctpl", label: "Cost templates (percentage of completion)", entity: "ProjectControl", alt: ["ProjectCostTemplate", "ProjCostTemplate"], set: "ProjectControls", on: "revrec", verified: false, extra: [t("ControlId", "Template", { key: true, required: true, max: 20 }), desc("Name", "Name")], signals: { names: ["cost.?templates?"], headings: ["controlid"] } }),
  item("Revenue recognition", { id: "ctplg", label: "Cost template cost lines", entity: "ProjectControlCostGroup", set: "ProjectControlCostGroups", keys: ["CostTemplateId", "CostLineId"], on: "revrec", after: ["pma:ctpl"], extra: [desc()] }),
  item("Revenue recognition", { id: "ctplc", label: "Cost template categories", entity: "ProjectCostTemplateLineCategory", set: "ProjectCostTemplateLineCategories", keys: ["ControlId", "CostGroupId", "ProjectCategoryId"], on: "revrec", after: ["pma:ctplg", "pma:cat"], refs: [{ field: "ProjectCategoryId", item: "pma:cat", match: "Category" }] }),
  item("Revenue recognition", { id: "ptype", label: "Period types", entity: "ProjectPeriod", alt: ["ProjectPeriodType", "ProjPeriod"], set: "ProjectPeriods", keys: ["PeriodId"], on: "revrec", extra: [desc()], signals: { names: ["period.?types?"], headings: ["periodid"] } }),
  item("Budget", { id: "fmodel", label: "Forecast models", entity: "ForecastModel", alt: ["ProjectForecastModel"], set: "ForecastModels", keys: ["ModelId"], on: "budget", extra: [desc("Name", "Name")] }),
  item("Structure", {
    id: "wbst", label: "Work breakdown templates", entity: "ProjWBSTemplateTask", alt: ["ProjectWorkBreakdownStructureTemplate", "WorkBreakdownStructureTemplate", "ProjWBSTemplate"], set: "ProjWBSTemplateTasks", keys: ["HierarchyId", "WBSId"], on: "wbs",
    after: ["pma:cat"], extra: [desc("Name", "Name"), n("Level", "Level")], prefill: WBS_PREFILL,
    signals: { names: ["wbs.?templates?", "work.?breakdown.?(structure)?.?templates?"], headings: ["hierarchyid", "wbsid"] },
  }),
  item("Structure", {
    id: "valpc", label: "Categories allowed per project", entity: "ProjValProjCategorySetUpEntityV2", alt: ["ProjectCategoryValidation", "ProjValidationProjectCategory"], set: "ProjValProjCategorySetUpEntitiesV2", keys: ["GroupId", "ProjId", "CategoryId"], optionalKeys: ["GroupId", "ProjId"], on: "validation",
    after: ["pma:cat", "pma:prj"], follows: { field: "ProjId", item: "pma:prj" }, refs: [{ field: "CategoryId", item: "pma:cat", match: "Category" }],
  }),
  item("Parameters", { id: "akey", label: "Item allocation keys", entity: "ProjectAllocationKey", set: "ProjectAllocationKeys", keys: ["AllocationKey"], extra: [desc("Name", "Name")], signals: { names: ["allocation.?keys?"], headings: ["allocationkey"] } }),
  item("Parameters", {
    id: "par", label: "Project management and accounting parameters", entity: "ProjectParameterEntity", alt: ["ProjectParameterV2"], set: "ProjectParameterEntities", keys: [], shape: "one",
    after: ["pma:cat", "pma:jn", "pma:cal", "pma:fmodel", "pma:akey"],
    refs: [
      { field: "DefaultCategoryHour", item: "pma:cat", match: "Category" }, { field: "DefaultCategoryItem", item: "pma:cat", match: "Category" }, { field: "DefaultCategoryFee", item: "pma:cat", match: "Category" },
      { field: "DefaultJournalNamesHour", item: "pma:jn", match: "Name" }, { field: "DefaultJournalNamesFee", item: "pma:jn", match: "Name" },
      // DefaultJournalNameItem is an inventory journal name and ExpenseJournalNameId an expense journal name: neither is a project journal name.
      { field: "DefaultWorkingCalendar", item: "pma:cal", match: "CalendarId" }, { field: "ForecastModel", item: "pma:fmodel", match: "ModelId" }, { field: "DefaultItemAllocationKey", item: "pma:akey", match: "AllocationKey" },
    ],
    signals: { names: ["project.?(management.?and.?accounting.?)?parameters?"], headings: [] },
  }),
  item("Parameters", { id: "form", label: "Project invoice forms", entity: "ProjectFormSetup", set: "ProjectFormSetups", keys: [], shape: "one", signals: { names: ["project.?form.?set.?up"], headings: [] } }),
  item("People", { id: "wrk", tip: "projectWorkers", label: "Workers", entity: "Worker", alt: ["Employee"], set: "Workers", keys: ["PersonnelNumber"], scope: "shared", write: "never", on: "hours", extra: [desc("Name", "Name")], signals: { names: ["^workers?$", "employee.?(list|master)"], headings: ["personnelnumber"] } }),
  item("People", { id: "emp", tip: "projectWorkers", label: "Employment in the company", entity: "Employment", set: "Employments", keys: ["PersonnelNumber", "LegalEntityId", "EmploymentStartDate", "EmploymentEndDate"], optionalKeys: ["EmploymentEndDate"], required: ["WorkerType"], scope: CF("LegalEntityId"), write: "never", on: "hours", after: ["pma:wrk"], signals: { names: ["employments?"], headings: ["personnelnumber", "employmentstartdate"] } }),

  // UNVERIFIED in this block: the entity names (the lists and keys are read on PMA_READ).
  item("Groups and categories", { id: "stages", label: "Project stages per project type", entity: "ProjectStageRuleSettingEntity", set: "ProjectStageRuleSettingEntities", keys: ["ProjStatus", "ProjType", "ProjStatusRule"], after: ["pma:stg"] }),
  item("Revenue recognition", { id: "grprev", label: "Revenue profiles", entity: "ProjRevenueProfileEntity", set: "ProjRevenueProfiles", keys: ["ProfileId"], after: ["pma:grp"] }),
  item("Revenue recognition", {
    id: "grprevr", label: "Revenue profile rules", entity: "ProjRevenueProfileRuleEntity", alt: ["ProjRevenueProfileRule"], set: "ProjRevenueProfileRules",
    keys: ["ProjectRevenueProfileId", "ProjectContractBillingMethod", "ProjectContractId", "ProjectId", "ProjectGroupId"], optionalKeys: ["ProjectContractBillingMethod", "ProjectContractId", "ProjectId", "ProjectGroupId"],
    after: ["pma:grprev", "pma:prj"], refs: [{ field: "ProjectRevenueProfileId", item: "pma:grprev", match: "ProfileId" }],
  }),
  item("Posting", { id: "interco", label: "Intercompany project invoicing", entity: "ProjectIntercompanyParameterEntity", set: "ProjectIntercompanyParameterEntities", keys: ["BorrowingLegalEntity"], after: ["pma:post"] }),
  item("People", { id: "ts", label: "Timesheet weeks", entity: "PeriodTimesheetWeek", set: "PeriodTimesheetWeeks", keys: ["PeriodId", "PeriodFrom", "PeriodTo"], on: "hours", after: ["pma:ptype"] }),
  item("People", { id: "valw", label: "Workers allowed per project", entity: "ProjValEmplProjTableEntity_DataEntity", set: "ProjValEmplProjTableEntity_DataEntities", keys: ["GroupId"], on: "validation", after: ["pma:prj", "pma:wrk"] }),
  item("People", { id: "valwc", label: "Workers allowed per category", entity: "ProjValEmplCategoryTableEntity_DataEntity", set: "ProjValEmplCategoryTableEntity_DataEntities", keys: ["GroupId"], on: "validation", after: ["pma:cat", "pma:wrk"] }),
  item("People", { id: "res", label: "Project resources", entity: "ProjectResource", set: "ProjectResources", keys: ["ResourceId", "ResourceCompanyId"], scope: "shared", on: "hours", after: ["pma:wrk"] }),
  // UNVERIFIED: the keys of the role list; D365's field list gives them.
  item("People", { id: "roles", label: "Project teams and roles", entity: "WorkerProjectRole", set: "WorkerProjectRoles", on: "hours", verified: false, after: ["pma:prj", "pma:res"] }),

  manualStep("hand", "Set by hand in D365", SET, undefined, [
    // UNVERIFIED: every menu path below.
    { id: "seqman", label: "Project numbers given from outside", detail: "The project number sequence must allow a number you give it.", d365: "Project management and accounting > Setup > Project management and accounting parameters > Number sequences" },
    { id: "est", label: "Estimates and the monthly recognition run", detail: "Create, post and reverse estimates each month.", d365: "Project management and accounting > Periodic > Estimates", on: "revrec" },
    { id: "budctl", label: "Project budget control", detail: "What is checked against the budget, and who may go over.", d365: "Project management and accounting > Setup > Project management and accounting parameters > Budget control", on: "budget" },
    { id: "dim", label: "Project financial dimension", detail: "Each project gets its own value of the project dimension.", d365: "Project management and accounting > Projects > All projects > Financial dimensions" },
    { id: "tprice", label: "Intercompany transfer prices", detail: "Prices one company charges another on projects.", d365: "Project management and accounting > Setup > Prices > Transfer price" },
    { id: "tsdel", label: "Timesheet delegates", detail: "Who may enter time for someone else.", d365: "Project management and accounting > Setup > Timesheets", on: "hours" },
    { id: "wbsmust", label: "Work breakdown structure before a project starts", detail: "D365 has no switch that forces it; a workflow or a check must be agreed.", d365: "Project management and accounting > Projects > All projects > Plan > Work breakdown structure", on: "wbs",
      assist: { read: { set: "ProjectTasks", scope: "co", fields: ["ProjectId"] }, check: { kind: "refs", item: "pma:prj", field: "ProjectId" }, why: "whyWbs" } },
  ]),
  manualStep("wf", "Approval workflows", SET, undefined, [
    { id: "budget", label: "Project budgets", detail: "Budget approval workflow", d365: "Project management and accounting > Setup > Project management and accounting workflows", assist: WORKFLOW },
    { id: "tsw", label: "Timesheets", detail: "Timesheet approval workflow", d365: "Project management and accounting > Setup > Project management and accounting workflows", assist: WORKFLOW },
    { id: "jrn", label: "Project journals", detail: "Journal approval workflow", d365: "Project management and accounting > Setup > Project management and accounting workflows", assist: WORKFLOW },
    { id: "inv", label: "Invoice proposals", detail: "Invoice proposal workflow", d365: "Project management and accounting > Setup > Project management and accounting workflows", assist: WORKFLOW },
    { id: "chg", label: "Change orders (budget revisions)", detail: "Budget revision workflow", d365: "Project management and accounting > Setup > Project management and accounting workflows", assist: WORKFLOW },
  ], { on: "approval" }),

  // ---- project records
  item(undefined, {
    id: "con", label: "Project contracts", entity: "ProjectContract", alt: ["ProjectContractHeader"], set: "ProjectContracts", keys: ["ProjectContractID"], required: ["SalesCurrency"], splits: true, after: ["ar:cust"],
    extra: [desc("Name", "Name")], signals: { names: ["project.?contracts?"], headings: ["projectcontractid", "salescurrency"] },
  }),
  item(undefined, {
    id: "fund", label: "Contract customers (funding sources)", entity: "ProjectFundingSource", set: "ProjectFundingSources", keys: ["ProjectContractID", "FundingSourceId"], after: ["pma:con"], follows: { field: "ProjectContractID", item: "pma:con" },
    refs: [{ field: "CustomerOrOrganization", item: "ar:cust", match: "CustomerAccount" }], extra: [t("FundingType", "Funding type"), t("CustomerOrOrganization", "Customer")],
    signals: { names: ["funding.?sources?", "contract.?customers?"], headings: ["fundingsourceid", "fundingtype"] },
  }),
  item(undefined, {
    id: "prj", label: "Projects", entity: "Project", alt: ["ProjectV2"], set: "Projects", keys: ["ProjectID"], required: ["ProjectName", "ProjectGroup", "ProjectType", "StartDate1"],
    after: ["pma:fund", "pma:grp", "pma:cal", "ar:cust", "gl:taxg"], follows: { field: "ProjectContractID", item: "pma:con" },
    refs: [{ field: "ProjectGroup", item: "pma:grp", match: "ProjectGroup" }, { field: "CustomerAccount", item: "ar:cust", match: "CustomerAccount" }, { field: "SalesTaxGroup", item: "gl:taxg", match: "TaxGroupCode" }],
    extra: [t("ProjectContractID", "Project contract"), t("CustomerAccount", "Customer account"), t("ProjectStage", "Project stage"), d("ProjectedStartDate", "Projected start date"), t("Calendar", "Working calendar"), t("SalesTaxGroup", "Sales tax group"), t("ParentProjectID", "Parent project")],
    // UNVERIFIED: the stage names of this D365. The card shows the stage it found, so a person confirms what "finished" means.
    leaveOut: { field: "ProjectStage", values: ["Finished", "Completed"] },
    signals: { names: ["^projects?$", "project.?(list|master)"], headings: ["projectid", "projectname", "projectgroup", "projectstage"] },
  }),
  item(undefined, {
    id: "wbs", label: "Work breakdown structure", entity: "ProjectTask", alt: ["ProjectWorkBreakdownStructureActivity", "ProjectActivity", "ProjActivity"], set: "ProjectTasks", keys: ["ProjectId", "TaskId"], required: ["TaskElementId"], on: "wbs",
    after: ["pma:prj", "pma:cat"], follows: { field: "ProjectId", item: "pma:prj" }, refs: [{ field: "ProjectId", item: "pma:prj" }], extra: [desc("Name", "Name")],
    signals: { names: ["wbs", "work.?breakdown"], headings: ["taskid", "taskelementid"] },
  }),
  item(undefined, {
    id: "frule", label: "Funding rules", entity: "ProjectFundingRule", set: "ProjectFundingRules",
    keys: ["ProjectContractId", "Priority", "ProjectId", "ActivityNumber", "TransactionType", "CategoryId", "CategoryGroupId", "ItemId", "EndDate", "StartDate", "ResourceId", "FundingSourceId"],
    optionalKeys: ["ProjectId", "ActivityNumber", "TransactionType", "CategoryId", "CategoryGroupId", "ItemId", "EndDate", "StartDate", "ResourceId"],
    after: ["pma:fund", "pma:prj", "pma:wbs"], follows: { field: "ProjectContractId", item: "pma:con" }, refs: [{ field: "FundingSourceId", item: "pma:fund", match: "FundingSourceId" }],
    signals: { names: ["funding.?rules?"], headings: ["priority", "fundingsourceid"] },
  }),
  item(undefined, {
    id: "miles", label: "Billing milestones", entity: "ProjectContractLineMilestone", alt: ["ProjectOnAccountTransaction", "ProjOnAccountTransaction"], set: "ProjectContractLineMilestones", keys: ["ContractLineMilestoneIdentifier"], required: ["ProjectNumber", "CurrencyCode", "ProjectContractId"], on: "milestones",
    after: ["pma:prj"], follows: { field: "ProjectContractId", item: "pma:con" }, extra: [n("Amount", "Amount")],
    signals: { names: ["milestones?", "on.?account"], headings: ["contractlinemilestoneidentifier", "milestone"] },
  }),
  // UNVERIFIED: the entity names of these lists.
  item(undefined, {
    id: "brule", label: "Contract lines (billing rules)", entity: "ProjectContractLine", set: "ProjectContractLines", keys: ["ProjectContractId", "LineSequenceNumber"], after: ["pma:con", "pma:prj"], follows: { field: "ProjectContractId", item: "pma:con" },
    signals: { names: ["contract.?lines?", "billing.?rules?"], headings: ["linesequencenumber"] },
  }),
  item(undefined, { id: "bsch", label: "Billing schedules", entity: "ProjSubBillScheduleTable", set: "ProjSubBillScheduleTables", keys: ["ScheduleNumber"], after: ["pma:brule"] }),
  // UNVERIFIED: the key of this list is long; D365's field list gives it.
  item(undefined, { id: "actest", label: "Activity estimates", entity: "ProjWBSActivityEstimate", set: "ProjWBSActivityEstimates", verified: false, on: "wbs", after: ["pma:wbs", "pma:cat"] }),
  manualStep("phand", "Set by hand in D365", RECORDS, undefined, [
    { id: "bud", label: "Project budgets", detail: "This D365 has no budget list to load: enter the original budgets of running projects, then submit and approve them.", d365: "Project management and accounting > Projects > All projects > Plan > Project budget", on: "budget" },
  ]),

  // ---- opening position. One journal, never sent record by record: it has no key, so a second send would post twice.
  entityStep({
    id: "open", tip: "projectOpen", label: "Opening balances of projects", group: OPENING, on: "opening", cutover: true, journal: true, scope: "co",
    // Not an entity name on purpose: it is never read and never sent.
    entity: "Project beginning balances journal",
    keys: ["ProjectID", "Kind", "CategoryId", "LineNumber"], optionalKeys: ["CategoryId"],
    required: ["TransactionDate", "Amount", "LedgerAccount"],
    extra: [n("Quantity", "Quantity"), n("SalesAmount", "Sales amount"), t("Description", "Description", { max: 60 })],
    refs: [{ field: "ProjectID", item: "pma:prj" }, { field: "CategoryId", item: "pma:cat", match: "Category" }],
    follows: { field: "ProjectID", item: "pma:prj" },
    after: ["pma:prj", "pma:cat", "pma:post", "gl:jn"],
    signals: { names: ["project.?(wip|opening|balances?)", "work.?in.?progress", "unbilled"], headings: ["projectid", "wip", "costamount", "ledgeraccount", "kind"] },
  }),
  manualStep("ohand", "Before the day", OPENING, undefined, [
    { id: "unposted", label: "Unposted timesheets, journals and invoice proposals", detail: "Post or delete them in the old company before the day; half-finished documents are not moved.", d365: "Project management and accounting > Journals",
      // UNVERIFIED: what this view holds (it was seen, not read), so it only informs.
      assist: { read: { set: "ProjectUnpostedTransViews", scope: "co", verified: false }, check: { kind: "zero" }, why: "whyUnposted" } },
    { id: "estrev", label: "Estimates of the running period", detail: "Reverse them in the old company and run them again in the new one.", d365: "Project management and accounting > Periodic > Estimates" },
  ], { on: "opening" }),
  { id: "prec", kind: "reconcile", recon: "project", of: "pma:open", posting: "pma:post", tip: "projectRecon", label: "Project balances = ledger", group: "Sign-off", on: "opening", after: ["pma:open", "gl:tb"] },
];

// The kinds of the journal are told in the template's "Fields" sheet through the column's name.
for (const s of steps) if (s.id === "open" && s.kind === "entity") {
  const labels: Record<string, string> = { ProjectID: "Project", Kind: "Kind: WIP cost, Accrued revenue or Invoiced on account", CategoryId: "Category", Amount: "Amount (company currency, debit positive)", LedgerAccount: "Ledger account in the old company" };
  s.entity.fields = s.entity.fields.map((f) => (labels[f.name] ? { ...f, label: labels[f.name] } : f));
}

const P = "Project management and accounting > Setup";
const REC = "Project management and accounting > Projects";
const WF = "Project management and accounting > Setup > Project management and accounting workflows";
const L = cov;
const NOT_USED = (what: string): string => `${what} is not part of this migration; it can be set up in D365 when the client asks for it.`;
const load = (id: string, label: string, path: string) => L(id, label, path, { state: "load", step: id });
const ifYes = (id: string, label: string, path: string, question: string) => L(id, label, path, { state: "ifYes", step: id, question });
const hand = (step: string) => (tick: string, label: string, path: string) => L(`${step}-${tick}`, label, path, { state: "manual", step, tick });
const checked = (step: string) => (tick: string, label: string, path: string) => L(`${step}-${tick}`, label, path, { state: "assist", step, tick });

const coverage: CoverageItem[] = [
  load("grp", "Project groups", `${P} > Posting`),
  load("catg", "Category groups", `${P} > Categories`),
  load("scat", "Shared categories", `${P} > Categories`),
  load("cat", "Project categories", `${P} > Categories`),
  load("lp", "Line properties", `${P} > Line properties`),
  load("lps", "Line property per project or category", `${P} > Line properties`),
  load("cal", "Working calendars", "Organization administration > Setup > Calendars"),
  load("stg", "Project stage names", `${P} > Projects`),
  load("jn", "Project journal names", `${P} > Journals`),
  load("post", "Ledger posting for projects", `${P} > Posting > Ledger posting setup`),
  ifYes("hcost", "Hour cost prices", `${P} > Prices`, "hours"),
  ifYes("hsales", "Hour sales prices", `${P} > Prices`, "hours"),
  load("xcost", "Expense cost prices", `${P} > Prices`),
  load("xsales", "Expense sales prices", `${P} > Prices`),
  ifYes("ctpl", "Cost templates", `${P} > Estimates`, "revrec"),
  ifYes("ctplg", "Cost template cost lines", `${P} > Estimates`, "revrec"),
  ifYes("ctplc", "Cost template categories", `${P} > Estimates`, "revrec"),
  ifYes("ptype", "Period types", `${P} > Estimates`, "revrec"),
  ifYes("fmodel", "Forecast models", "Budgeting > Setup > Basic budgeting > Budget models", "budget"),
  ifYes("wbst", "Work breakdown templates", `${P} > Projects`, "wbs"),
  ifYes("valpc", "Categories allowed per project", `${P} > Validation`, "validation"),
  load("akey", "Item allocation keys", `${P} > Setup > Item allocation keys`),
  load("par", "Project parameters", `${P} > Setup > Project management and accounting parameters`),
  load("form", "Project invoice forms", `${P} > Forms > Form setup`),
  ifYes("wrk", "Workers", "Human resources > Workers", "hours"),
  ifYes("emp", "Employment in the company", "Human resources > Workers", "hours"),

  L("hand-seq", "Number sequences for projects", P, { state: "otherModule", module: "General ledger" }),
  hand("hand")("seqman", "Project numbers given from outside", P),
  load("stages", "Project stage rules", P),
  load("grprev", "Revenue profiles", P),
  load("grprevr", "Revenue profile rules", P),
  hand("hand")("est", "Estimates", "Project management and accounting > Periodic > Estimates"),
  hand("hand")("budctl", "Budget control", P),
  L("hand-ret", "Retention on contracts", "Project management and accounting > Project contracts", { state: "otherModule", module: "Accounts receivable" }),
  hand("hand")("dim", "Project financial dimension", REC),
  load("interco", "Intercompany project invoicing", `${P} > Prices`),
  hand("hand")("tprice", "Intercompany transfer prices", `${P} > Prices`),
  ifYes("ts", "Timesheet weeks", `${P} > Timesheets`, "hours"),
  hand("hand")("tsdel", "Timesheet delegates", `${P} > Timesheets`),
  ifYes("valw", "Workers allowed per project", `${P} > Validation`, "validation"),
  ifYes("valwc", "Workers allowed per category", `${P} > Validation`, "validation"),
  checked("hand")("wbsmust", "Work breakdown structure before start", REC),
  checked("wf")("budget", "Budget approval workflow", WF),
  checked("wf")("tsw", "Timesheet approval workflow", WF),
  checked("wf")("jrn", "Journal approval workflow", WF),
  checked("wf")("inv", "Invoice proposal workflow", WF),
  checked("wf")("chg", "Change order workflow", WF),

  load("con", "Project contracts", "Project management and accounting > Project contracts"),
  load("fund", "Contract customers", "Project management and accounting > Project contracts"),
  load("prj", "Projects", REC),
  ifYes("wbs", "Work breakdown structure", REC, "wbs"),
  load("frule", "Funding rules", "Project management and accounting > Project contracts"),
  ifYes("miles", "Billing milestones", "Project management and accounting > Project contracts", "milestones"),
  load("brule", "Contract lines (billing rules)", "Project management and accounting > Project contracts"),
  load("bsch", "Billing schedules", "Project management and accounting > Project contracts"),
  L("phand-sub", "Sub-projects", REC, { state: "sameAs", item: "prj" }),
  ifYes("roles", "Project teams and roles", REC, "hours"),
  hand("phand")("bud", "Project budgets", REC),
  ifYes("actest", "Activity estimates", REC, "wbs"),

  ifYes("open", "Opening balances of projects", "Project management and accounting > Journals > Beginning balances", "opening"),
  checked("ohand")("unposted", "Unposted documents", "Project management and accounting > Journals"),
  hand("ohand")("estrev", "Estimates of the running period", "Project management and accounting > Periodic > Estimates"),
  ifYes("prec", "Project balances = ledger", "Sign-off", "opening"),

  L("retterms", "Customer retention terms", P, { state: "otherModule", module: "Accounts receivable" }),
  L("oinv", "Open project invoices", "Opening position", { state: "otherModule", module: "Accounts receivable" }),
  L("oret", "Retentions held", "Opening position", { state: "otherModule", module: "Accounts receivable" }),
  L("expjn", "Expense journal names", `${P} > Journals`, { state: "otherModule", module: "General ledger" }),
  L("ireq", "Item requirements", REC, { state: "notUsed", reason: "Item requirements are created from running work, not migrated." }),
  L("prod", "Production orders on projects", REC, { state: "otherModule", module: "Production control" }),
  L("sitewh", "Site warehouses", REC, { state: "otherModule", module: "Inventory management" }),
  ifYes("res", "Project resources", `${P} > Resources`, "hours"),
  L("alloc", "Cost allocation rules", `${P} > Posting`, { state: "notUsed", reason: "Allocation of shared plant cost is designed after go-live; it is not part of this migration." }),
  L("fcast", "Forecasts", REC, { state: "notUsed", reason: "Forecasts are entered again in the new company." }),
  L("grants", "Grants", P, { state: "notUsed", reason: NOT_USED("Grant accounting") }),
  L("subc", "Subcontracts", P, { state: "notUsed", reason: NOT_USED("Subcontract billing") }),
  L("daily", "Timesheets, journals, invoice proposals, estimates and inquiries", "Project management and accounting > Journals, Periodic, Inquiries", { state: "dailyWork" }),
];

const YN = ["Yes", "No"];
const questions: Question[] = [
  {
    key: "revrec", group: "Revenue and posting", label: "Revenue of fixed-price projects", title: "When is the revenue of a fixed-price project recognised?", ask: "always",
    options: ["By percentage of completion", "When the contract is complete", "Not in D365"], offWhen: ["Not in D365"], standard: "By percentage of completion",
    find: "revenue recognized using Percentage of Completion (POC), recognition independent of invoicing, completed contract",
    infer: { item: "pma:ctpl", kind: "any", yes: "By percentage of completion", no: "When the contract is complete" },
  },
  {
    key: "posting", group: "Revenue and posting", label: "Project ledger accounts", title: "One set of ledger accounts, or one per stage?", ask: "always",
    options: ["One set for every project", "One per project group", "One per category"], standard: "One set for every project",
    subs: { "One per project group": "Each stage can have its own WIP account" },
    find: "unbilled revenue account, WIP accounts, separate accounts for Produced, Delivered and Certified, WIP stages Production, Yard, Delivery, Installation, project ledger posting",
    infer: { item: "pma:post", kind: "distinct", field: "ProjectGroup", one: "One set for every project", many: "One per project group" },
  },
  {
    key: "wbs", group: "Projects", label: "Work breakdown structure", title: "Must every project have a work breakdown structure?", options: ["No", "Yes"],
    find: "mandatory WBS creation during project setup, WBS validation before project activation, all cost and revenue captured against WBS elements",
    infer: { item: "pma:wbs", kind: "any", yes: "Yes", no: "No" },
  },
  {
    key: "wbsshape", group: "Projects", label: "Levels of the work breakdown structure", title: "Which levels does the work breakdown structure have?", ask: "always", when: { key: "wbs", is: "Yes" },
    options: [PHASES, LEVELS, TODAY], standard: PHASES, subs: { [PHASES]: "As the requirements document, section 3", [LEVELS]: "Type is element type; as the fit-gap list" },
    find: "WBS covering Production, Transportation, Installation/Erection; standardize WBS by Building, Zone, Floor, Element Type, Erection Sequence",
  },
  {
    key: "milestones", group: "Projects", label: "Open billing milestones", title: "Bring the open billing milestones of running projects?", options: ["No", "Yes, the open ones"],
    find: "billing milestones managed through sales orders, fixed-price project contract, sales order lines for Supply, Delivery, Erection, Variations, Retention",
    infer: { item: "pma:miles", kind: "any", yes: "Yes, the open ones", no: "No" },
  },
  {
    key: "budget", group: "Costs", label: "Project budget control", title: "Control spending against a project budget?", options: ["No", "Block over budget", "Warn only"],
    find: "project budgets created in D365, budget approval workflow, system will block purchase orders or change requests exceeding approved budget",
  },
  {
    key: "hours", group: "Costs", label: "Hours booked to projects", title: "Do people book hours to projects?", options: ["No", "Yes"],
    find: "workers submit project timesheets referencing WBS, bulk upload timesheets, labor cost at project and WBS level",
    infer: { item: "pma:hcost", kind: "any", yes: "Yes", no: "No" },
  },
  {
    key: "validation", group: "Costs", label: "Limits on categories and workers", title: "Limit which categories and workers a project may use?", options: ["No", "Yes"],
    find: "cost category controls, validation of categories or workers allowed on a project",
    infer: { item: "pma:valpc", kind: "any", yes: "Yes", no: "No" },
  },
  {
    key: "approval", group: "Projects", label: "Approvals on projects", title: "Approval before budgets, timesheets, journals and change orders take effect?", options: ["No", "Yes"],
    find: "budget approval workflow, timesheet approval workflow, journal approval workflow, change order approval, mandatory approval before execution",
  },
  {
    key: "opening", group: "Opening position", label: "Opening position of running projects", title: "How do running projects start in the new company?", ask: "always",
    options: ["Balances, one line per project", "With every open transaction", "At zero"], offWhen: ["At zero"], standard: "Balances, one line per project",
    subs: { "Balances, one line per project": "Fewer lines; the ledger agrees project by project", "With every open transaction": "Every hour, expense, item and fee still to bill" },
    find: "opening balances of running projects at cut-over, work in progress, unbilled revenue, which transactions are migrated",
  },
];

export const PMA_MODULE: ModuleDef = {
  id: "pma", label: "Project management and accounting", frd: "", find: "project management, project accounting, WBS, project contracts, project budget, revenue recognition, work in progress, timesheets", available: true, targets: ["fo"],
  sequences: [],
  coverage,
  prereqs: [
    { id: "coa", kind: "object", object: "main_accounts", label: "Chart of accounts", sub: "GL module" },
    { id: "dim", kind: "object", object: "dimension_values", label: "Financial dimensions", sub: "GL module" },
    { id: "cust", kind: "object", object: "customers", label: "Customers", sub: "AR module" },
    { id: "tax", kind: "confirm", label: "Sales tax groups", sub: "GL module" },
    { id: "jrn", kind: "confirm", label: "Journal names", sub: "Project and opening balance journals" },
  ],
  questions,
  steps,
};
