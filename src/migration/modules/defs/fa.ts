import { ACCOUNT_MAP_ITEM } from "../accountMap";
import type { CoverageItem, EntityField, ModuleDef, Question, StepDef } from "../types";
import { cov, entityStep, manualStep, type EntitySpec } from "./kit";

// Fixed assets on Finance & Operations (docs/design/migration-inventory-fa.md, section 4). The lists, keys and fields marked FA_READ were read from UAT on
// that day. The book itself (AssetBookTable) has no list D365 gives, so it is a tick; FixedAssetValueModels and FixedAssetBooksV2 are the books of
// each asset, not the book. Anything not marked is UNVERIFIED: the reading job takes keys and scope from D365.

const FA_READ = "2026-12-30";
const t = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "text", ...o });
const n = (name: string, label: string, o: Partial<EntityField> = {}): EntityField => ({ name, label, type: "number", ...o });
const words = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, ".?");
const SET = "Fixed asset set-up";
const ASSETS = "Assets";
const LISTS = "Asset lists";
const ACC = "MainAccountIdDisplayValue", OFFSET = "OffsetMainAccountIdDisplayValue";
// A posting line is for one asset group (AccountGroupings "GroupId", the group in AccountRelation) or for all (AccountRelation empty): the account map
// translates its accounts for that group.
const POSTING = { fields: [ACC, OFFSET], group: "AccountRelation" };
const accountRefs = [{ field: ACC, item: "gl:mach", match: "MainAccountId" }, { field: OFFSET, item: "gl:mach", match: "MainAccountId" }];
const accountFields = [t(ACC, "Main account"), t(OFFSET, "Offset account")];
// UNVERIFIED: the money and run-state fields of an asset and its books. An asset brought without values starts as D365 starts a new one: not yet acquired.
const NO_VALUES = ["Price", "Amount", "Value$", "^Status$", "^LastDepreciation"];
// Brazil-only tax fields. D365 refuses an asset sent with their empty values (PCBC, 2026-12-30: ExceptionTaxationRateDenominator 0); left out, it fills its own.
const BRAZIL = ["^ExceptionTaxation", "^TaxationCodeFor", "^FiscalEstablishment", "ICMS"];

/** An item on this floor: per company unless said, switched by the gate question unless said, recognised in a file by its name. */
const item = (part: string, o: Omit<EntitySpec, "group" | "part">): StepDef =>
  entityStep({
    group: part === ASSETS ? ASSETS : SET, part, scope: "co", on: "scope", ...o,
    signals: o.signals ?? { names: [words(o.label)], headings: o.keys?.[0] ? [o.keys[0].toLowerCase()] : [] },
  });

const steps: StepDef[] = [
  { id: "q", kind: "questions", label: "Fixed asset questions", group: SET },

  item("Books", { id: "dep", label: "Depreciation profiles", entity: "DepreciationProfile", set: "DepreciationProfiles", after: ["gl:fcal"] }),
  // The new company's own sequence code is taken (the old company's code in it is replaced, or the new company has the same code). Without one the
  // group is made without a sequence and without automatic numbers. No sequence is created.
  item("Groups", {
    id: "grp", label: "Fixed asset groups", entity: "FixedAssetGroup", set: "FixedAssetGroups", keys: ["FixedAssetGroupId"], verified: FA_READ, after: ["gl:seq"],
    perCompany: ["NumberSequenceCode"], refs: [{ field: "NumberSequenceCode", item: "gl:seq", match: "NumberSequenceCode" }],
    mayBeEmpty: { NumberSequenceCode: { AutonumberFixedAssets: "No" } },
  }),
  item("Groups", {
    id: "gbs", label: "Books per group", entity: "FixedAssetGroupValueModelSetup", set: "FixedAssetGroupValueModelSetups", keys: ["FixedAssetGroupId", "ValueModelId"], verified: FA_READ,
    // After the posting lines: a group's book names its posting profile, which the lines make.
    after: ["fa:grp", "fa:dep", "fa:ppl"], refs: [{ field: "FixedAssetGroupId", item: "fa:grp", match: "FixedAssetGroupId" }],
  }),
  // The posting profile itself has no list of its own: its lines carry it (PostingProfileId, Description).
  item("Posting", {
    id: "ppl", label: "Posting profile accounts", entity: "FixedAssetPostingProfile", set: "FixedAssetPostingProfiles",
    keys: ["PostingProfileId", "TransactionType", "ValueModelId", "AccountGroupings", "AccountRelation"], optionalKeys: ["AccountRelation"], verified: FA_READ,
    after: ["fa:grp", "gl:mach", ACCOUNT_MAP_ITEM], accounts: POSTING,
    refs: [...accountRefs, { field: "AccountRelation", item: "fa:grp", match: "FixedAssetGroupId" }],
    extra: [t("Description", "Description"), ...accountFields],
    signals: { names: ["fixed.?asset.?(posting|accounts?)", "fa.?(posting|accounts?)"], headings: ["postingprofileid", "transactiontype", "valuemodelid", "accountgroupings", "accountrelation", "mainaccountiddisplayvalue"] },
  }),
  item("Posting", {
    id: "ppd", label: "Disposal accounts", entity: "FixedAssetPostingProfileDisposal", set: "FixedAssetPostingProfileDisposals",
    after: ["fa:ppl", "gl:mach", ACCOUNT_MAP_ITEM], accounts: POSTING, refs: accountRefs,
    extra: [t("PostingProfileId", "Posting profile"), t("SaleOrScrap", "Sale or scrap"), t("ValueModelId", "Book"), t("AccountGroupings", "Account code"), t("AccountRelation", "Account relation"), t("PostValue", "Post value"), ...accountFields],
  }),
  // A company keeps its own parameters: they name its own journals and sequences. Read and shown, never written.
  item("Parameters", {
    id: "par", label: "Fixed asset parameters", entity: "AssetParameter", set: "AssetParameters", keys: [], shape: "one", write: "never",
    signals: { names: ["fixed.?asset.?parameters?"], headings: [] },
  }),

  manualStep("hand", "Set by hand in D365", SET, undefined, [
    // UNVERIFIED: every menu path below.
    { id: "book", label: "Books in the new company", detail: "Each book of the old company, made once. D365 gives no list to copy them.", d365: "Fixed assets > Setup > Books" },
    { id: "seq", label: "Number sequences for fixed assets", detail: "Only if the new company has none of its own.", d365: "Fixed assets > Setup > Fixed asset parameters > Number sequences",
      assist: { read: { set: "NumberSequencesV2References", scope: { companyField: "ScopeValue" }, fields: ["DataTypeName", "NumberSequenceCode"] }, check: { kind: "rows" }, why: "whySeqCodes" } },
    { id: "jn", label: "Fixed asset journal names", detail: "They are journal names of the ledger floor.", d365: "General ledger > Journal setup > Journal names" },
    { id: "cap", label: "Capitalization thresholds and purchase-order rules", detail: "When a purchase becomes an asset.", d365: "Fixed assets > Setup > Fixed asset parameters > Purchase orders" },
    { id: "missacc", label: "Accounts the new chart lacks", detail: "Create them on the Ledger floor (Main accounts), never here.", d365: "General ledger > Chart of accounts > Accounts > Main accounts" },
  ], { on: "scope" }),

  // The per-company lists an asset names. D365 refuses an asset whose location or condition the company lacks (PCBC, 2026-12-30: 25 assets).
  // UNVERIFIED: the entity names; the reading job tries each name and takes the list, keys and scope from D365.
  item(LISTS, { id: "loc", label: "Fixed asset locations", entity: "FixedAssetLocation", alt: ["AssetLocation", "AssetLocationEntity"], on: "assets" }),
  item(LISTS, { id: "cond", label: "Fixed asset conditions", entity: "FixedAssetCondition", alt: ["AssetCondition", "AssetConditionEntity"], on: "assets" }),
  item(ASSETS, {
    id: "asset", label: "Fixed assets", entity: "FixedAsset", alt: ["AssetFixedAssetV2"], set: "FixedAssets", on: "assets", after: ["fa:grp", "fa:gbs", "fa:loc", "fa:cond"], notCopied: [...NO_VALUES, ...BRAZIL],
    refs: [{ field: "AssetLocationId", item: "fa:loc" }, { field: "AssetConditionId", item: "fa:cond" }],
    // UNVERIFIED: the data type name of the fixed asset number sequence.
    numbered: { sequence: "AssetId", label: "Fixed asset number" },
  }),
  item(ASSETS, {
    id: "abook", label: "Books of each asset", entity: "FixedAssetBookV2", set: "FixedAssetBooksV2", keys: ["FixedAssetNumber", "BookId"], verified: FA_READ, on: "assets",
    after: ["fa:asset", "fa:gbs"], follows: { field: "FixedAssetNumber", item: "fa:asset" }, notCopied: NO_VALUES,
  }),
  // One journal, never sent record by record: a second send would post twice.
  entityStep({
    id: "open", label: "Opening values of assets", group: ASSETS, part: ASSETS, on: "values", cutover: true, journal: true, scope: "co",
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
  hand("book", "Books", `${P} > Books`),
  ifYes("grp", "Fixed asset groups", `${P} > Fixed asset groups`),
  ifYes("gbs", "Books per group", `${P} > Fixed asset groups > Books`),
  L("pp", "Posting profiles", `${P} > Fixed asset posting profiles`, { state: "sameAs", item: "ppl" }),
  ifYes("ppl", "Posting profile accounts", `${P} > Fixed asset posting profiles`),
  ifYes("ppd", "Disposal accounts", `${P} > Fixed asset posting profiles > Disposal`),
  ifYes("par", "Fixed asset parameters", `${P} > Fixed asset parameters`),
  L("hand-seq", "Number sequences for fixed assets", `${P} > Fixed asset parameters`, { state: "assist", step: "hand", tick: "seq" }),
  hand("jn", "Fixed asset journal names", "General ledger > Journal setup > Journal names"),
  hand("cap", "Capitalization thresholds", `${P} > Fixed asset parameters`),
  hand("missacc", "Accounts the new chart lacks", "General ledger > Chart of accounts"),
  ifYes("loc", "Fixed asset locations", `${P} > Fixed asset locations`, "assets"),
  ifYes("cond", "Fixed asset conditions", `${P} > Fixed asset conditions`, "assets"),
  ifYes("asset", "Fixed assets", "Fixed assets > Fixed assets", "assets"),
  ifYes("abook", "Books of each asset", "Fixed assets > Fixed assets", "assets"),
  ifYes("open", "Opening values of assets", "Fixed assets > Journal entries", "values"),

  L("seqgl", "Number sequences", "Organization administration > Number sequences", { state: "otherModule", module: "General ledger" }),
  L("jngl", "Journal names", "General ledger > Journal setup", { state: "otherModule", module: "General ledger" }),
  L("reasons", "Reason codes", "Organization administration > Setup", { state: "otherModule", module: "General ledger" }),
  L("fcal", "Fiscal calendars", "General ledger > Calendars", { state: "otherModule", module: "General ledger" }),
  L("majt", "Major types", P, { state: "notUsed", reason: NOT("Major types") }),
  L("lease", "Leases", "Asset leasing", { state: "notUsed", reason: NOT("Lease accounting") }),
  L("ins", "Insurance", P, { state: "notUsed", reason: NOT("Insurance") }),
  L("spec", "Special depreciation", P, { state: "notUsed", reason: NOT("Special depreciation") }),
  L("prov", "Provisions", P, { state: "notUsed", reason: NOT("Provisions") }),
  L("budg", "Asset budgets", "Fixed assets > Periodic", { state: "notUsed", reason: NOT("Asset budgets") }),
  L("recon", "Asset values = ledger", "Sign-off", { state: "notUsed", reason: "No values are moved unless the opening values are brought, so there is nothing to compare." }),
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
    key: "assets", group: "Fixed assets", label: "Assets", title: "Bring the assets, without their values?", ask: "always", when: { key: "scope", is: COPY },
    options: [LEAVE, BRING], offWhen: [LEAVE], standard: LEAVE,
    find: "fixed asset register, the list of assets and their books",
  },
  {
    key: "values", group: "Fixed assets", label: "Opening values of the assets", title: "Bring the opening values of the assets too?", ask: "always", when: { key: "assets", is: BRING },
    options: [LEAVE, BRING], offWhen: [LEAVE], standard: LEAVE,
    find: "asset opening balances, acquisition values, accumulated depreciation at cut-over",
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
