import type { CoverageItem, EntityField, ModuleDef, Question, StepDef } from "../types";
import { cov, entityStep, manualStep, type EntitySpec } from "./kit";

// Fixed assets on Finance & Operations (docs/design/migration-inventory-fa.md, section 4). Every entity and list name below was read from D365's own
// metadata on 2026-12-29, except the posting profile names (no list was found for them) and the assets list. Their keys were not read, so no item is
// marked `verified` (a verified item needs its keys): each is read before anything is planned and takes its keys and scope from D365. Every field
// name below (references, sequences, accounts) is UNVERIFIED. A reference to another fixed-asset list names no field there,
// so it is checked against that list's key once D365 has given it.

const t = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "text", ...o });
const n = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "number", ...o });
const words = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, ".?");
const SET = "Fixed asset set-up";
const ASSETS = "Assets";

/** An item on this floor: per company unless said, switched by the gate question unless said, recognised in a file by its name. */
const item = (part: string, o: Omit<EntitySpec, "group" | "part">): StepDef =>
  entityStep({
    group: part === ASSETS ? ASSETS : SET, part, scope: "co", on: "scope", ...o,
    signals: o.signals ?? { names: [words(o.label)], headings: o.keys?.[0] ? [o.keys[0].toLowerCase()] : [] },
  });

const steps: StepDef[] = [
  { id: "q", kind: "questions", label: "Fixed asset questions", group: SET },

  item("Books", { id: "dep", label: "Depreciation profiles", entity: "DepreciationProfile", set: "DepreciationProfiles" }),
  item("Books", { id: "book", label: "Books", entity: "FixedAssetValueModel", set: "FixedAssetValueModels", after: ["fa:dep", "gl:fcal"], refs: [{ field: "DepreciationProfile", item: "fa:dep" }] }),
  // UNVERIFIED: the field of the group's number sequence. The new company's own code is taken (the company code in the old one is replaced); the check
  // proves the new company has it, and a card asks when it has not. No sequence is created.
  item("Groups", {
    id: "grp", label: "Fixed asset groups", entity: "FixedAssetGroup", set: "FixedAssetGroups", after: ["gl:seq"],
    perCompany: ["NumberSequenceCode"], refs: [{ field: "NumberSequenceCode", item: "gl:seq", match: "NumberSequenceCode" }],
  }),
  item("Groups", { id: "gbs", label: "Books per group", entity: "FixedAssetGroupValueModelSetup", set: "FixedAssetGroupValueModelSetups", after: ["fa:grp", "fa:book"], refs: [{ field: "AssetGroup", item: "fa:grp" }, { field: "BookId", item: "fa:book" }] }),
  // UNVERIFIED: no list was found for the posting profile names; if none answers, they are set by hand.
  item("Posting", { id: "pp", label: "Posting profiles", entity: "AssetLedger", set: "AssetLedgers" }),
  // UNVERIFIED: the account fields of a posting line. An account the new company's chart lacks is a reference card; nothing is created here.
  item("Posting", {
    id: "ppl", label: "Posting profile accounts", entity: "FixedAssetPostingProfile", set: "FixedAssetPostingProfiles",
    after: ["fa:pp", "fa:book", "fa:grp", "gl:mach"],
    refs: [
      { field: "MainAccountId", item: "gl:mach", match: "MainAccountId" }, { field: "OffsetMainAccountId", item: "gl:mach", match: "MainAccountId" },
      { field: "BookId", item: "fa:book" }, { field: "AssetGroup", item: "fa:grp" },
    ],
    extra: [t("PostingProfile", "Posting profile"), t("BookId", "Book"), t("AssetGroup", "Fixed asset group"), t("TransactionType", "Transaction type"), t("MainAccountId", "Main account"), t("OffsetMainAccountId", "Offset account")],
    signals: { names: ["fixed.?asset.?(posting|accounts?)", "fa.?(posting|accounts?)"], headings: ["assetgroup", "book", "valuemodel", "acquisition", "accumulateddepreciation", "depreciationexpense", "mainaccount"] },
  }),
  item("Posting", { id: "ppd", label: "Disposal accounts", entity: "FixedAssetPostingProfileDisposal", set: "FixedAssetPostingProfileDisposals", after: ["fa:pp", "gl:mach"], refs: [{ field: "MainAccountId", item: "gl:mach", match: "MainAccountId" }] }),
  item("Parameters", {
    id: "par", label: "Fixed asset parameters", entity: "AssetParameter", set: "AssetParameters", keys: [], shape: "one", after: ["fa:pp", "fa:book"],
    signals: { names: ["fixed.?asset.?parameters?"], headings: [] },
  }),

  manualStep("hand", "Set by hand in D365", SET, undefined, [
    // UNVERIFIED: every menu path below.
    { id: "seq", label: "Number sequences for fixed assets", detail: "Only if the new company has none of its own.", d365: "Fixed assets > Setup > Fixed asset parameters > Number sequences",
      assist: { read: { set: "NumberSequencesV2References", scope: { companyField: "ScopeValue" }, fields: ["DataTypeName", "NumberSequenceCode"] }, check: { kind: "rows" }, why: "whySeqCodes" } },
    { id: "jn", label: "Fixed asset journal names", detail: "They are journal names of the ledger floor.", d365: "General ledger > Journal setup > Journal names" },
    { id: "cap", label: "Capitalization thresholds and purchase-order rules", detail: "When a purchase becomes an asset.", d365: "Fixed assets > Setup > Fixed asset parameters > Purchase orders" },
    { id: "missacc", label: "Accounts the new chart lacks", detail: "Create them on the Ledger floor (Main accounts), never here.", d365: "General ledger > Chart of accounts > Accounts > Main accounts" },
  ], { on: "scope" }),

  item(ASSETS, { id: "asset", label: "Fixed assets", entity: "FixedAsset", alt: ["AssetFixedAssetV2"], set: "FixedAssets", on: "assets", after: ["fa:grp", "fa:book"] }),
  item(ASSETS, { id: "abook", label: "Books of each asset", entity: "FixedAssetBookV2", set: "FixedAssetBooksV2", on: "assets", after: ["fa:asset", "fa:book"], follows: { field: "FixedAssetNumber", item: "fa:asset" } }),
  // One journal, never sent record by record: a second send would post twice.
  entityStep({
    id: "open", label: "Opening values of assets", group: ASSETS, part: ASSETS, on: "assets", cutover: true, journal: true, scope: "co",
    // Not an entity name on purpose: it is never read and never sent.
    entity: "Fixed asset opening journal",
    keys: ["FixedAssetNumber", "BookId", "TransactionType"], required: ["TransactionDate", "Amount"],
    extra: [n("Amount", "Amount"), t("Description", "Description", { max: 60 })],
    refs: [{ field: "FixedAssetNumber", item: "fa:asset" }], follows: { field: "FixedAssetNumber", item: "fa:asset" }, after: ["fa:asset", "fa:abook", "gl:jn"],
    signals: { names: ["fixed.?asset.?(opening|balances?|values?)", "asset.?register"], headings: ["fixedassetnumber", "acquisitionprice", "accumulateddepreciation"] },
  }),
];

const P = "Fixed assets > Setup";
const L = cov;
const ifYes = (id: string, label: string, path: string, question = "scope") => L(id, label, path, { state: "ifYes", step: id, question });
const hand = (tick: string, label: string, path: string) => L(`hand-${tick}`, label, path, { state: "manual", step: "hand", tick });
const NOT = (what: string): string => `${what} is not part of this copy; it can be set up in D365 when the client asks for it.`;

const coverage: CoverageItem[] = [
  ifYes("dep", "Depreciation profiles", `${P} > Depreciation > Depreciation profiles`),
  ifYes("book", "Books", `${P} > Books`),
  ifYes("grp", "Fixed asset groups", `${P} > Fixed asset groups`),
  ifYes("gbs", "Books per group", `${P} > Fixed asset groups > Books`),
  ifYes("pp", "Posting profiles", `${P} > Fixed asset posting profiles`),
  ifYes("ppl", "Posting profile accounts", `${P} > Fixed asset posting profiles`),
  ifYes("ppd", "Disposal accounts", `${P} > Fixed asset posting profiles > Disposal`),
  ifYes("par", "Fixed asset parameters", `${P} > Fixed asset parameters`),
  L("hand-seq", "Number sequences for fixed assets", `${P} > Fixed asset parameters`, { state: "assist", step: "hand", tick: "seq" }),
  hand("jn", "Fixed asset journal names", "General ledger > Journal setup > Journal names"),
  hand("cap", "Capitalization thresholds", `${P} > Fixed asset parameters`),
  hand("missacc", "Accounts the new chart lacks", "General ledger > Chart of accounts"),
  ifYes("asset", "Fixed assets", "Fixed assets > Fixed assets", "assets"),
  ifYes("abook", "Books of each asset", "Fixed assets > Fixed assets", "assets"),
  ifYes("open", "Opening values of assets", "Fixed assets > Journal entries", "assets"),

  L("seqgl", "Number sequences", "Organization administration > Number sequences", { state: "otherModule", module: "General ledger" }),
  L("jngl", "Journal names", "General ledger > Journal setup", { state: "otherModule", module: "General ledger" }),
  L("reasons", "Reason codes", "Organization administration > Setup", { state: "otherModule", module: "General ledger" }),
  L("fcal", "Fiscal calendars", "General ledger > Calendars", { state: "otherModule", module: "General ledger" }),
  L("loct", "Asset locations", P, { state: "notUsed", reason: NOT("Asset locations") }),
  L("majt", "Major types", P, { state: "notUsed", reason: NOT("Major types") }),
  L("cond", "Asset conditions", P, { state: "notUsed", reason: NOT("Asset conditions") }),
  L("lease", "Leases", "Asset leasing", { state: "notUsed", reason: NOT("Lease accounting") }),
  L("ins", "Insurance", P, { state: "notUsed", reason: NOT("Insurance") }),
  L("spec", "Special depreciation", P, { state: "notUsed", reason: NOT("Special depreciation") }),
  L("prov", "Provisions", P, { state: "notUsed", reason: NOT("Provisions") }),
  L("budg", "Asset budgets", "Fixed assets > Periodic", { state: "notUsed", reason: NOT("Asset budgets") }),
  L("recon", "Asset values = ledger", "Sign-off", { state: "notUsed", reason: "No values are moved unless the assets are brought, so there is nothing to compare." }),
  L("daily", "Journals, depreciation runs and disposals", "Fixed assets > Journal entries, Periodic", { state: "dailyWork" }),
];

const COPY = "Copy", LEAVE = "Leave out", BRING = "Bring them";
const questions: Question[] = [
  {
    key: "scope", group: "Fixed assets", label: "Fixed asset set-up", title: "Copy the fixed asset set-up?", ask: "always",
    options: [COPY, LEAVE], offWhen: [LEAVE], standard: COPY,
    find: "fixed asset groups, books, depreciation profiles, fixed asset posting profiles, fixed asset accounts",
    infer: { item: "fa:grp", kind: "any", yes: COPY, no: LEAVE },
  },
  {
    key: "assets", group: "Fixed assets", label: "Assets and their opening values", title: "Bring the assets and their opening values?", ask: "always", when: { key: "scope", is: COPY },
    options: [LEAVE, BRING], offWhen: [LEAVE], standard: LEAVE,
    find: "fixed asset register, asset opening balances, acquisition values, accumulated depreciation at cut-over",
  },
];

export const FA_MODULE: ModuleDef = {
  id: "fa", label: "Fixed assets", frd: "4", find: "fixed assets, depreciation, asset groups, books, fixed asset posting profiles", available: true, targets: ["fo"],
  sequences: [],
  coverage,
  prereqs: [
    { id: "coa", kind: "object", object: "main_accounts", label: "Chart of accounts", sub: "GL module" },
    { id: "jrn", kind: "confirm", label: "Journal names", sub: "Fixed asset journals" },
    { id: "cal", kind: "confirm", label: "Fiscal calendar", sub: "GL module" },
  ],
  questions,
  steps,
};
