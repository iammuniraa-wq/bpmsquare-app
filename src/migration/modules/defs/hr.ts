import type { CoverageItem, EntityField, ModuleDef, Question, StepDef } from "../types";
import { cov, entityStep, manualStep, type EntitySpec } from "./kit";

// Human resources on Finance & Operations, core HR only (docs/design/migration-inventory-fa.md, section 5): departments, jobs, positions, workers,
// employments and position assignments. A COPY: each worker of the source company gets an employment in each new company; the source company is never
// written and nothing ends there. Workers and the organisation lists are one list for every company in F&O, so they are only checked.
// `Workers` and `Employments` were READ from a live system on 2026-12-26 (docs/design/migration-d365-facts.md); every other name is UNVERIFIED.
// Personal items read and keep only the fields written here (section 5.5): no birth date, identification number, address, bank or pay.

const HR_READ = "2026-12-26";
const t = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "text", ...o });
const d = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "date", ...o });
const words = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, ".?");
const CF = (field: string): { companyField: string } => ({ companyField: field });
const SET = "Human resources set-up";
const PEOPLE = "People";

const item = (part: string, o: Omit<EntitySpec, "group" | "part">): StepDef =>
  entityStep({
    group: part === PEOPLE ? PEOPLE : SET, part, scope: "co", on: "scope", ...o,
    signals: o.signals ?? { names: [words(o.label)], headings: o.keys?.[0] ? [o.keys[0].toLowerCase()] : [] },
  });
/** One list for every company: read and compared, never written. */
const global = (part: string, o: Omit<EntitySpec, "group" | "part" | "scope" | "write">): StepDef => item(part, { ...o, scope: "shared", write: "never", tip: o.tip ?? "sharedList" });

const steps: StepDef[] = [
  { id: "q", kind: "questions", label: "Human resources questions", group: SET },

  global("Organization", { id: "dept", label: "Departments", entity: "Department", alt: ["OperatingUnit"], set: "Departments" }),
  global("Jobs", { id: "jtype", label: "Job types", entity: "JobType", set: "JobTypes" }),
  global("Jobs", { id: "jfun", label: "Job functions", entity: "JobFunction", set: "JobFunctions" }),
  global("Jobs", { id: "job", label: "Jobs", entity: "Job", set: "Jobs", after: ["hr:jtype", "hr:jfun"] }),
  global("Jobs", { id: "title", label: "Titles", entity: "WorkerTitle", alt: ["Title"], set: "WorkerTitles" }),
  // UNVERIFIED: whether positions carry a company. If they do, these two become loads by dropping `write: "never"`.
  global("Positions", { id: "pos", label: "Positions", entity: "Position", alt: ["PositionV2"], set: "Positions", after: ["hr:job", "hr:dept"] }),
  global("Positions", { id: "phier", label: "Position hierarchies (reporting lines)", entity: "PositionHierarchy", set: "PositionHierarchies", after: ["hr:pos"] }),
  global(PEOPLE, {
    id: "wrk", tip: "hrWorkers", label: "Workers", entity: "Worker", alt: ["Employee"], set: "Workers", keys: ["PersonnelNumber"], verified: HR_READ, personal: true,
    extra: [t("Name", "Name", { max: 60 })], signals: { names: ["^workers?$", "employee.?(list|master)"], headings: ["personnelnumber"] },
  }),
  // The copy: the source company's employments, each given the new company's code. The first write proves D365 takes an insert.
  item(PEOPLE, {
    id: "emp", tip: "hrCopy", label: "Employment in the company", entity: "Employment", set: "Employments", keys: ["PersonnelNumber", "LegalEntityId", "EmploymentStartDate", "EmploymentEndDate"],
    optionalKeys: ["EmploymentEndDate"], required: ["WorkerType"], scope: CF("LegalEntityId"), verified: HR_READ, personal: true, on: "people",
    // An ended employment copied over would make someone who left the source company look like a former employee of the new one.
    openOnly: "EmploymentEndDate",
    after: ["hr:wrk"], refs: [{ field: "PersonnelNumber", item: "hr:wrk", match: "PersonnelNumber" }],
    signals: { names: ["employments?"], headings: ["personnelnumber", "employmentstartdate"] },
  }),
  // UNVERIFIED: the list and its keys; positions are shared in standard F&O, so the assignment is checked, not written.
  global(PEOPLE, {
    id: "asg", label: "Worker-position assignments", entity: "PositionWorkerAssignment", set: "PositionWorkerAssignments", personal: true, on: "people", after: ["hr:pos", "hr:emp"],
    extra: [t("PositionId", "Position"), t("PersonnelNumber", "Personnel number"), d("ValidFrom", "Valid from"), d("ValidTo", "Valid to")],
  }),
  item("Parameters", {
    id: "par", label: "Human resources parameters", entity: "HumanResourcesParameters", alt: ["HcmParameters", "HRMParameters"], set: "HumanResourcesParameters", keys: [], shape: "one",
    signals: { names: ["human.?resources?.?parameters?", "hr.?parameters?"], headings: [] },
  }),

  manualStep("hand", "Set by hand in D365", SET, undefined, [
    // UNVERIFIED: every menu path below.
    { id: "seq", label: "Number sequences for human resources", detail: "The new company keeps its own; the personnel number sequence is shared.", d365: "Human resources > Links > Human resources parameters > Number sequences",
      assist: { read: { set: "NumberSequencesV2References", scope: CF("ScopeValue"), fields: ["DataTypeName", "NumberSequenceCode"] }, check: { kind: "rows" }, why: "whySeqCodes" } },
    { id: "primary", label: "Primary position of each worker", detail: "Where D365 asks for one per company.", d365: "Human resources > Workers > Workers > Position" },
    { id: "user", label: "Each person linked to a D365 user", detail: "Approvals need the approver's user.", d365: "System administration > Users > Users" },
  ], { on: "scope" }),
];

const HRP = "Human resources";
const L = cov;
const ifYes = (id: string, label: string, path: string, question = "scope") => L(id, label, path, { state: "ifYes", step: id, question });
const hand = (tick: string, label: string, path: string) => L(`hand-${tick}`, label, path, { state: "manual", step: "hand", tick });
const OUT = "HR administration is not part of this copy.";
const PERSON = "Personal details stay in D365; they belong to the person, who is the same in every company.";

const coverage: CoverageItem[] = [
  ifYes("dept", "Departments", `${HRP} > Departments`),
  ifYes("jtype", "Job types", `${HRP} > Jobs > Job types`),
  ifYes("jfun", "Job functions", `${HRP} > Jobs > Job functions`),
  ifYes("job", "Jobs", `${HRP} > Jobs`),
  ifYes("title", "Titles", `${HRP} > Workers > Titles`),
  ifYes("pos", "Positions", `${HRP} > Positions`),
  ifYes("phier", "Position hierarchies", `${HRP} > Positions > Position hierarchies`),
  ifYes("wrk", "Workers", `${HRP} > Workers`),
  ifYes("emp", "Employment in the company", `${HRP} > Workers > Employment`, "people"),
  ifYes("asg", "Worker-position assignments", `${HRP} > Positions > Worker assignment`, "people"),
  ifYes("par", "Human resources parameters", `${HRP} > Links > Human resources parameters`),
  L("hand-seq", "Number sequences for human resources", `${HRP} > Links > Human resources parameters`, { state: "assist", step: "hand", tick: "seq" }),
  hand("primary", "Primary position of each worker", `${HRP} > Workers`),
  hand("user", "Person linked to a D365 user", "System administration > Users"),

  L("comp", "Compensation", `${HRP} > Compensation`, { state: "notUsed", reason: OUT }),
  L("ben", "Benefits", `${HRP} > Benefits`, { state: "notUsed", reason: OUT }),
  L("leave", "Leave and absence", `${HRP} > Leave and absence`, { state: "notUsed", reason: OUT }),
  L("perf", "Performance", `${HRP} > Performance`, { state: "notUsed", reason: OUT }),
  L("course", "Courses", `${HRP} > Courses`, { state: "notUsed", reason: OUT }),
  L("skill", "Skills", `${HRP} > Competencies`, { state: "notUsed", reason: OUT }),
  L("pay", "Payroll", "Payroll", { state: "notUsed", reason: OUT }),
  L("addr", "Worker addresses", `${HRP} > Workers`, { state: "notUsed", reason: PERSON }),
  L("bank", "Worker bank accounts", `${HRP} > Workers`, { state: "notUsed", reason: PERSON }),
  L("ident", "Identification numbers", `${HRP} > Workers`, { state: "notUsed", reason: PERSON }),
  L("daily", "Hire, transfer and terminate", `${HRP} > Workers`, { state: "dailyWork" }),
];

const COPY = "Copy", LEAVE = "Leave out", PEOPLE_YES = "Yes, copy the employments", SETUP_ONLY = "Set-up only";
const questions: Question[] = [
  {
    key: "scope", group: "Human resources", label: "Human resources set-up", title: "Copy human resources?", ask: "always",
    options: [COPY, LEAVE], offWhen: [LEAVE], standard: COPY,
    find: "human resources, departments, jobs, positions, reporting lines, workers, employees",
    infer: { item: "hr:emp", kind: "any", yes: COPY, no: LEAVE },
  },
  {
    key: "people", group: "Human resources", label: "Employments in the new company", title: "Give every worker of the source an employment in the new company?", ask: "always", when: { key: "scope", is: COPY },
    options: [PEOPLE_YES, SETUP_ONLY], offWhen: [SETUP_ONLY], standard: PEOPLE_YES,
    subs: { [PEOPLE_YES]: "The source company is not changed" },
    find: "employees of the new company, employment in the new legal entity, workers moved or copied to the new company",
  },
  {
    key: "positions", group: "Human resources", label: "Positions in the new company", title: "Which positions do the people hold in the new company?", ask: "always", when: { key: "scope", is: COPY },
    options: ["The same positions", "New positions from a file"], standard: "The same positions",
    subs: { "New positions from a file": "Drop the file on Positions and Assignments" },
    find: "positions, position numbers, reporting lines per company",
  },
];

export const HR_MODULE: ModuleDef = {
  id: "hr", label: "Human resources", frd: "", find: "human resources, departments, jobs, positions, workers, employments", available: true, targets: ["fo"],
  sequences: [],
  coverage,
  prereqs: [{ id: "le", kind: "confirm", label: "Company exists", sub: "Foundation" }],
  questions,
  steps,
};
