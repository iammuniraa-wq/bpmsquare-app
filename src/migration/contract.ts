// The contract of the Migration product. Pure types and constants, no imports: every other folder in src/migration builds against this file.
// Nothing in src/migration may import from BPMSquare, except src/migration/host (see boundary.test.ts), so the folder can be lifted out
// and run as a product of its own.

export const SOURCE_TYPES = ["ax2009", "ax2012", "nav", "bc_onprem", "gp", "fo", "bc", "files"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
export const TARGET_TYPES = ["fo", "bc"] as const;
export type TargetType = (typeof TARGET_TYPES)[number];
export type AccessMode = "bridge" | "online" | "files";

export const SOURCE_INFO: Record<SourceType, { label: string; note: string; access: AccessMode[] }> = {
  ax2009: { label: "AX 2009", note: "On your server", access: ["bridge", "files"] },
  ax2012: { label: "AX 2012", note: "R2 and R3, on your server", access: ["bridge", "files"] },
  nav: { label: "NAV", note: "2009 to 2018, on your server", access: ["bridge", "files"] },
  bc_onprem: { label: "Business Central on-premises", note: "2019 and later", access: ["bridge", "files"] },
  gp: { label: "GP", note: "On your server", access: ["bridge", "files"] },
  fo: { label: "Finance & Operations", note: "Another D365 system", access: ["online", "files"] },
  bc: { label: "Business Central online", note: "Another D365 system", access: ["online", "files"] },
  files: { label: "Files", note: "Excel or CSV, any system", access: ["files"] },
};
export const TARGET_INFO: Record<TargetType, { label: string; note: string }> = {
  fo: { label: "Finance & Operations", note: "D365 Finance and Supply Chain" },
  bc: { label: "Business Central", note: "Online" },
};

// ---- the common model ------------------------------------------------------------------------------------------------------------------

export const OBJECT_IDS = [
  "main_accounts", "dimension_values", "payment_terms", "customer_groups", "vendor_groups", "item_groups", "units", "warehouses",
  "customers", "vendors", "items", "bank_accounts",
  "sales_orders", "sales_order_lines", "purchase_orders", "purchase_order_lines", "customer_invoices", "vendor_invoices",
  "ledger_balances", "stock_on_hand", "bank_balances", "ledger_history",
] as const;
export type ObjectId = (typeof OBJECT_IDS)[number];
export type GroupId = "setup" | "master" | "documents" | "balances";

/** A list of codes whose old value may need a new one (Values tab). */
export const LIST_IDS = [
  "currency", "country", "unit", "payment_terms", "customer_group", "vendor_group", "item_group", "warehouse", "tax_group", "item_tax_group",
  "main_account", "dimension_name", "dimension_value",
] as const;
export type ListId = (typeof LIST_IDS)[number];

export type FieldType = "text" | "number" | "date" | "bool";
export type FieldDef = {
  id: string; label: string; type: FieldType;
  required?: boolean;
  /** Longest text both targets accept; the check reports a longer value. */
  max?: number;
  /** The value is the key of a record of this object, so it follows that record's new number. */
  ref?: ObjectId;
  /** The value is a code of this list, so the project's value list applies. */
  list?: ListId;
  /** Name, phone, e-mail, tax number, address. */
  personal?: boolean;
};
export type ObjectDef = {
  id: ObjectId; label: string; group: GroupId;
  /** Field ids that identify one record inside one company. The key string joins them with "|". */
  key: string[];
  /** Field shown as the name of a record. */
  title: string;
  fields: FieldDef[];
  /** Loaded after these. */
  needs: ObjectId[];
  /** When this object moves, its codes are valid new values of the list. */
  provides?: ListId;
  /** Switched off in a new project until the user wants it. */
  optional?: boolean;
};

export type Scalar = string | number | boolean | null;
/** One row as the old system gave it: old column names. */
export type SourceRow = Record<string, Scalar>;
/** One record in the common model: field ids of ObjectDef, plus "x:<name>" for a field the user added. Dates are "YYYY-MM-DD". */
export type Canonical = Record<string, Scalar>;

// ---- project set-up --------------------------------------------------------------------------------------------------------------------

export type ProjectKind = "full" | "copy";
export type ProjectStage = "setup" | "testing" | "signed_off" | "live" | "cleared";
export type SystemRole = "source" | "target_test" | "target_live";
export type SystemStatus = "new" | "ok" | "failed";

/** Not secret. `url`: the F&O address, or the Business Central environment name. */
export type SystemConfig = { url?: string; directory_id?: string; client_id?: string };
export type SystemSecrets = { client_secret?: string };
export type OnlineProduct = "fo" | "bc";

export type CompanyMode = "as_is" | "change" | "merge" | "skip";
export type CompanyMap = {
  old_code: string; old_name: string; old_currency: string | null;
  mode: CompanyMode;
  new_code: string; new_name: string; new_currency: string | null;
  /** Put in front of every customer, vendor, item, bank and order number of this company; keeps a merge free of clashes. */
  key_prefix: string;
  /** true: document numbers start again in the new system; false: continue. */
  restart_numbers: boolean;
};

export const FIELD_RULES = ["as_is", "map", "fixed", "empty"] as const;
/** as_is: take it over. map: use the value list. fixed: always `fixed`. empty: leave it empty. */
export type FieldRuleKind = (typeof FIELD_RULES)[number];
export type FieldRule = {
  /** Field id of the object, or "x:<name>". */
  field: string;
  /** Old column; null when there is none. */
  source: string | null;
  rule: FieldRuleKind;
  fixed?: string | null;
  /** Only for "x:" fields: the field name in the new system, and its label here. */
  target?: string | null;
  label?: string | null;
  /** A named clean-up of the old value (engine/transforms.ts); never code from outside. */
  transform?: TransformId | null;
  /** The clean-up's one setting: the country code of `phone`, the number of digits of `postcode`. */
  param?: string | null;
  /** Columns tried in order when the value is still empty, each with its own clean-up. */
  also?: { source: string; transform?: TransformId | null; param?: string | null }[];
};

export const TRANSFORMS = ["digits", "first_of_list", "phone", "po_box", "postcode", "tax_id_15", "upper", "lower", "yes_no"] as const;
export type TransformId = (typeof TRANSFORMS)[number];

/** Rows whose column does not match are skipped, never deleted. */
export type KeepRule = { column: string; match: "equals" | "starts_with"; values: string[] };

/** One field of the new system's own entity, read from it. */
export type ModelField = { name: string; label: string; type: string; required: boolean; key: boolean };
export type ObjectModel = { source: "target"; entity: string; read_at: string; fields: ModelField[] };

export type Confidence = "sure" | "check";
export type ProposalItem =
  | { id: string; kind: "assign"; field: string; label: string; target: string | null; source: string; transform: TransformId | null; param: string | null; also: NonNullable<FieldRule["also"]>; confidence: Confidence; why: string; status: ProposalStatus }
  | { id: string; kind: "skip"; source: string; reason: "system" | "built" | "not_a_field" | "defaults" | "no_match"; why: string; confidence: Confidence; status: ProposalStatus }
  | { id: string; kind: "keep"; rule: KeepRule; why: string; confidence: Confidence; status: ProposalStatus };
export type ProposalStatus = "open" | "approved" | "rejected";
export type Proposal = { created_at: string; columns: number; empty: string[]; items: ProposalItem[]; note: string | null };

// ---- checking (engine) -----------------------------------------------------------------------------------------------------------------

export type RecordState = "read" | "ready" | "waiting" | "loaded" | "failed" | "skipped";
export type ProblemCode = "no_value" | "missing" | "too_long" | "bad_number" | "bad_date" | "no_ref" | "duplicate" | "no_company" | "load_failed";
export type Problem = { code: ProblemCode; field: string | null; list?: ListId; value?: string; message: string };

export type CheckedRecord = {
  old_company: string; old_key: string;
  new_company: string | null; new_key: string | null;
  title: string; data: Canonical | null;
  state: "ready" | "waiting" | "skipped";
  problems: Problem[];
};
export type RefKey = { object: ObjectId; company: string; key: string };
export const SEP = "\u0001";
export const refId = (r: RefKey): string => [r.object, r.company, r.key].join(SEP);

export type CheckContext = {
  object: ObjectId;
  target: TargetType;
  companies: CompanyMap[];
  fields: FieldRule[];
  /** New value per list, by old value exactly as the old system spells it. Missing = not decided. */
  values: Map<ListId, Map<string, string>>;
  /** Codes that already exist in the new system, per list. */
  existing: Map<ListId, ReadonlySet<string>>;
  /** Records that already exist in the new system, per object, as NEW COMPANY + SEP + NEW KEY in capitals. A record found here is not loaded again (it is "skipped"). Missing object: nothing is known, load as usual. */
  existingKeys?: ReadonlyMap<ObjectId, ReadonlySet<string>>;
  /** Objects that are part of this project. A ref to an object outside it is passed through unchanged (with the company's prefix). */
  included: ReadonlySet<ObjectId>;
  /** Only rows that match load; the rest are skipped. */
  keep?: KeepRule | null;
  /** The old codes, upper-cased, of the set-up data this project read, per list it provides. A list not here: nothing is known. */
  read?: ReadonlyMap<ListId, ReadonlySet<string>>;
  /** refId (old company, old key) -> new key, for referenced records that exist in the copy. Missing = the record was not read. */
  refs: Map<string, string>;
  /** new_company + SEP + new_key -> old_company + SEP + old_key of records of this object seen so far; the engine adds to it. */
  taken: Map<string, string>;
  /** The order of the new system's default dimensions, for a value written by position ("--C\-0032---P26/14--"). Null: not known. */
  dimOrder?: DimOrder | null;
};
export type DimOrder = { delimiter: string; segments: string[] };

// ---- reading ---------------------------------------------------------------------------------------------------------------------------

export type SourceCompany = { code: string; name: string; currency: string | null };
/** Upper-cased table name -> upper-cased column names, as the old database really has them. */
export type SourceSchema = Record<string, string[]>;

export const METRICS = ["debit", "credit", "customers", "vendors", "stock", "bank"] as const;
export type Metric = (typeof METRICS)[number];
export const METRIC_LABEL: Record<Metric, string> = {
  debit: "Trial balance, debit", credit: "Trial balance, credit", customers: "Customers owe us", vendors: "We owe vendors", stock: "Stock value", bank: "Bank balances",
};
export type Totals = Partial<Record<Metric, number>>;

export type ReadContext = { company: string; schema: SourceSchema; cutover: string | null };

/** An old system read by the bridge program: only SELECT statements, built here, run there. */
export interface BridgePack {
  id: SourceType;
  /** Output columns: code, name, currency. `name` may be empty. */
  companiesSql: string;
  /** For packs whose company list cannot carry the currency. One row, output column: currency. Asked per company after the schema. */
  currencySql?(ctx: ReadContext): string | null;
  /** Output columns: table_name, column_name. Only the tables this pack reads. */
  schemaSql: string;
  /** Old column offered for each field of an object; null when this old system has none. Columns of `sql` beyond these are allowed (the user can map them to an added field). */
  columns(object: ObjectId): Record<string, string | null>;
  /** One SELECT whose output columns carry the names in `columns`, or null when this company has no such data. Columns the database lacks become NULL. */
  sql(object: ObjectId, ctx: ReadContext): string | null;
  /** Control total straight from the old system, independent of the rows read. One row, output column: amount. */
  totalSql(metric: Metric, ctx: ReadContext): string | null;
}

/** An online D365 system as the source. */
export interface OnlinePack {
  id: OnlineProduct;
  columns(object: ObjectId): Record<string, string | null>;
  /** Metrics `total` reads independently of the rows. For the others the old amount is the sum of the records read, and the screen says so. */
  ownTotals: readonly Metric[];
  companies(client: OnlineClient): Promise<SourceCompany[]>;
  /** One page; `next` null = finished. */
  read(client: OnlineClient, object: ObjectId, ctx: { company: string; cutover: string | null; cursor: string | null }): Promise<{ rows: SourceRow[]; next: string | null }>;
  total(client: OnlineClient, metric: Metric, ctx: { company: string; cutover: string | null }): Promise<number | null>;
}

// ---- talking to D365 -------------------------------------------------------------------------------------------------------------------

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export class OnlineError extends Error {
  /** `retryAfter`: seconds the system asked us to wait (HTTP 429 Retry-After), when it said. */
  constructor(message: string, readonly status: number, readonly retryable = false, readonly retryAfter?: number) {
    super(message);
    this.name = "OnlineError";
  }
}
/** Signed-in HTTP client of one D365 system. Paths are relative to `base`, or an absolute address on the same host (paging links). */
export interface OnlineClient {
  product: OnlineProduct;
  /** F&O: https://<host> (paths start with /data/...). BC: https://api.businesscentral.dynamics.com/v2.0/<environment> (paths start with /api/...). */
  base: string;
  get<T = unknown>(path: string): Promise<T>;
  post<T = unknown>(path: string, body?: unknown, headers?: Record<string, string>): Promise<T>;
  patch<T = unknown>(path: string, body: unknown, headers?: Record<string, string>): Promise<T>;
  /** Raw bytes, for package files. `signed`: an address that carries its own signature (Azure storage): no bearer token is sent. */
  putBytes(url: string, bytes: Uint8Array, opts: { contentType: string; signed: boolean; method?: "PUT" | "PATCH"; headers?: Record<string, string> }): Promise<void>;
  getBytes(url: string, opts: { signed: boolean }): Promise<Uint8Array>;
}

// ---- loading ---------------------------------------------------------------------------------------------------------------------------

export type LoadRecord = { id: string; key: string; data: Canonical; /** A ledger balance of a control account: the sub-ledger journals post it, so the target sends it to the offset account. */ control?: boolean };
export type LoadPoll =
  | { status: "running"; ticket: string }
  | { status: "done"; errors: { key: string; message: string }[] }
  | { status: "failed"; message: string };

export interface TargetAdapter {
  type: TargetType;
  /** Largest number of records in one load call. */
  batch: number;
  supports(object: ObjectId): boolean;
  /** Field name in the new system, for the Fields tab. Null: the new system does not take this field. */
  fieldName(object: ObjectId, field: string): string | null;
  test(client: OnlineClient): Promise<{ ok: true; companies: SourceCompany[] } | { ok: false; message: string }>;
  /** Codes that already exist in the new system. Empty when the list cannot be read. */
  listValues(client: OnlineClient, list: ListId, company: string | null): Promise<{ value: string; label: string }[]>;
  /** Creates the company when it is missing. */
  ensureCompany(client: OnlineClient, company: CompanyMap): Promise<{ created: boolean }>;
  /** `tag` marks everything this run loads (journal names, descriptions), so totals read back only that. Loading the same key twice updates it. */
  start(client: OnlineClient, p: { object: ObjectId; company: string; records: LoadRecord[]; tag: string; extra: FieldRule[]; cutover: string }): Promise<{ ticket: string }>;
  poll(client: OnlineClient, ticket: string): Promise<LoadPoll>;
  /** What the new system holds after the load, read back from it. A metric it cannot read is left out. */
  totals(client: OnlineClient, company: string, tag: string): Promise<Totals>;
  /** Totals this system cannot give back at all: the user checks them by hand and ticks them. */
  unreadable?: readonly Metric[];
  /** A load this run already started for these records, when the answer of start() was lost. Only needed where sending again would add a second time. */
  findTicket?(client: OnlineClient, p: { object: ObjectId; company: string; tag: string; keys: string[] }): Promise<{ ticket: string } | null>;
  /** The entity whose fields an added field may name, and every field of it as the new system describes it. Null: not for this object. */
  entityFields?(client: OnlineClient, object: ObjectId): Promise<{ entity: string; fields: ModelField[] } | null>;
  /** The entity entityFields reads, without asking the new system; null when there is none. */
  entityOf?(object: ObjectId): string | null;
  /** Every writable field of a public entity, by its name; used by the module steps that have no object of their own. */
  entityFieldsByName?(client: OnlineClient, entity: string): Promise<{ entity: string; fields: ModelField[]; /** The OData collection of the entity, when the metadata names it. */ set?: string | null; /** The entity has dataAreaId (one company's records); false = shared by every company; null = not known. */ company?: boolean | null }>;
  /** What the new system already has, read only: the facts the prerequisite check and the build-order levels show. */
  facts?(client: OnlineClient, q: FactsQuery): Promise<TargetFacts>;
  /** The records of one public collection of a company, selected fields as text; null when the collection cannot be read. Read only. */
  /** How many records a list holds, without reading them. Some D365 lists (views) answer a count at once but take minutes to give their rows. */
  count?(client: OnlineClient, q: { set: string; company: string | null; filter?: string }): Promise<number | null>;
  records?(client: OnlineClient, q: { set: string; company: string | null; select: string[]; /** An OData filter added to the company one (a list that is per company through its own field). */ filter?: string; /** Filled with D365's own short line when it refuses the list for good. Never holds an address or a secret. */ why?: { message: string | null } }): Promise<Record<string, string>[] | null>;
  /** Who the connection writes as, which company its session works in, and each company's number sequence for these data types. Read only. */
  context?(client: OnlineClient, q: { clientId: string | null; companies: string[]; sequences: string[]; sets: string[] }): Promise<ConnectionContext>;
  /** Writes one record of a set-up list at a time through OData. A refusal of D365 comes back as a result; anything else is thrown. */
  writer?: RecordWriter;
  /** Sends the rows of one module step as a Data management package; follow it with `poll`. Only for a step whose data entity is known. */
  pushEntity?(client: OnlineClient, p: { step: string; entity: string; target: string; company: string; tag: string; key: string[]; columns: string[]; rows: Scalar[][] }): Promise<{ ticket: string }>;
  /** The order of the default dimensions in a display value, as the new system writes it. Null when it cannot be read. */
  dimensionOrder?(client: OnlineClient): Promise<DimOrder | null>;
}

/** What the company check of the building shows (modules/context.ts). */
export type ConnectionContext = {
  /** The D365 user the connection writes as; null when it could not be read. */
  user: string | null;
  /** The company the connection's session works in; null when it could not be told. */
  company: string | null;
  /** How the company was told: the session's own records, or the user's default company. */
  how: "session" | "user" | null;
  /** Why the user or the company could not be read, in plain words. */
  message: string | null;
  /** By company (upper case), by sequence data type: the sequence code, and whether it takes typed numbers (null: not read). */
  sequences: Record<string, Record<string, { code: string | null; manual: boolean | null }>>;
};

export type WriteScope = "co" | "shared" | { companyField: string };
export type WriteTarget = { set: string; keys: readonly string[]; scope: WriteScope };
export type WriteResult =
  | { ok: true; key: string; dropped: string[] }
  | { ok: false; key: string; status: number; message: string; dropped: string[] };
export interface RecordWriter {
  insert(client: OnlineClient, target: WriteTarget, rec: Record<string, Scalar>, company: string): Promise<WriteResult>;
  update(client: OnlineClient, target: WriteTarget, rec: Record<string, Scalar>, fields: readonly string[], company: string): Promise<WriteResult>;
  /** Which of these keys the company holds now, without case. */
  keys(client: OnlineClient, target: WriteTarget, keys: readonly Record<string, Scalar>[], company: string): Promise<Set<string>>;
}

/** A read-only look at one collection: does it hold any record, in the company (when `company` is true) or at all. */
export type Probe = { id: string; set: string; company: boolean };
export type FactsQuery = { companies: string[]; probes: Probe[]; sequences: string[] };
export type CompanyFacts = {
  exists: boolean; currency: string | null; country: string | null; chart: string | null;
  /** The fiscal calendar of the ledger is set; null = could not be read. */
  calendar: boolean | null;
  /** Number sequence names found in the company; null = could not be read. */
  sequences: string[] | null;
  /** Probe id -> the collection holds a record (1) or not (0); null = could not be read. */
  probes: Record<string, number | null>;
};
export type TargetFacts = {
  companies: Record<string, CompanyFacts>;
  /** The active dimension formats of the system, as the segment names in order; null = could not be read. */
  dimensions: { ledger: string[] | null; fallback: string[] | null } | null;
};

// ---- storage ---------------------------------------------------------------------------------------------------------------------------

export type ProjectRow = {
  id: string; tenant_id: string; ref: string; name: string; kind: ProjectKind;
  source_type: SourceType; target_type: TargetType; access: AccessMode;
  stage: ProjectStage;
  /** Balances and open documents as of this day. */
  cutover: string | null;
  /** kind = copy: the old code of the one company copied. */
  options: {
    copy_company?: string;
    /** kind = copy: the companies the copy goes to, the first one first. Absent in a project made before there could be several: its one target is its company map. */
    copy_targets?: CopyTarget[];
    /** The order of financial dimensions the client's requirements name (for example "Department-CostCenter-Project"); the prerequisite check compares it with D365. */
    dimension_order?: string;
    /** Old account numbers whose balance arrives through open invoices, bank balances or stock. */
    control_accounts?: string[];
    /** Totals the user checked by hand, as "runId|metric|COMPANY". */
    checked?: string[];
    /** How the project starts (docs/design/migration-2050.md section 3). Absent: "copy" when kind is copy, else "move". */
    start?: "copy" | "fresh" | "move";
  };
  signed_off_by: string | null; signed_off_at: string | null; signed_off_run: string | null;
  created_by: string | null; created_at: string; updated_at: string;
};
export type CopyTarget = { code: string; name: string; currency: string };
export type SystemRow = {
  id: string; tenant_id: string; project_id: string; role: SystemRole; product: SourceType; config: SystemConfig;
  /** Sealed JSON of SystemSecrets. */
  secrets: string | null;
  status: SystemStatus; message: string | null; checked_at: string | null; info: { companies?: SourceCompany[] };
};
export type BridgeRow = {
  id: string; tenant_id: string; project_id: string; token_hash: string; last_seen_at: string | null; version: string | null; machine: string | null;
  schema: SourceSchema | null; revoked_at: string | null; created_at: string;
};
export type CompanyRow = CompanyMap & { id: string; tenant_id: string; project_id: string };
export type ObjectRow = {
  id: string; tenant_id: string; project_id: string; object: ObjectId; included: boolean; fields: FieldRule[];
  /** Old columns seen in the rows read. */
  columns: string[];
  /** The new system's field list, once read. Null until then, or while the SQL of this step has not run. */
  model?: ObjectModel | null;
  proposal?: Proposal | null;
  keep?: KeepRule | null;
  total: number; ready: number; waiting: number; loaded: number; failed: number; read_at: string | null;
};
export type ValueRow = { id: string; tenant_id: string; project_id: string; list: ListId; old_value: string; new_value: string | null; origin: "auto" | "user"; used: number };
export type TargetValueRow = { tenant_id: string; project_id: string; list: ListId; value: string; label: string };
export type RecordRow = {
  id: string; tenant_id: string; project_id: string; object: ObjectId; old_company: string; old_key: string;
  new_company: string | null; new_key: string | null; title: string;
  /** Plain objects here; the Supabase store seals them before they reach the database. */
  raw: SourceRow; data: Canonical | null;
  state: RecordState; problems: Problem[]; loaded_run: string | null;
  /** The final run that put this record into the live system. Never cleared: such a record is not sent there again. */
  live_run: string | null;
};
export type RunKind = "test" | "final";
export type RunStatus = "running" | "done" | "gaps" | "failed" | "stopped";
export type RunRow = {
  id: string; tenant_id: string; project_id: string; no: number; kind: RunKind; status: RunStatus; tag: string;
  started_at: string; finished_at: string | null; loaded: number; failed: number; message: string | null; started_by: string | null;
};
export type TotalRow = { tenant_id: string; project_id: string; run_id: string | null; metric: Metric; company: string; old_amount: number | null; new_amount: number | null };

/** companies, schema, currency, read, control: reading. target_values, check: engine. company, load, poll, totals, finish: one run. evidence: reads one set-up list of D365 (no run). item: writes one set-up list record by record (one run). */
export const JOB_KINDS = ["companies", "schema", "currency", "read", "control", "target_values", "check", "company", "load", "poll", "totals", "finish", "evidence", "item"] as const;
export type JobKind = (typeof JOB_KINDS)[number];
export type JobStatus = "queued" | "leased" | "done" | "failed" | "stopped";
/** `cut`: how often in a row a server step of this job was cut off before it could save (its lease ran out); the store counts it on claim. */
export type JobState = { cursor?: string | null; ticket?: string | null; ids?: string[]; rows?: number; last_seq?: number; cut?: number };
export type JobRow = {
  id: string; tenant_id: string; project_id: string; run_id: string | null; seq: number; kind: JobKind;
  /** Who does it: our server, or the bridge program. */
  worker: "server" | "bridge";
  object: ObjectId | null; company: string | null; metric: Metric | null;
  status: JobStatus; attempts: number;
  /** Not before this moment (ISO). While leased: the end of the lease. */
  not_before: string;
  state: JobState;
  message: string | null;
};
export type NewJob = Pick<JobRow, "project_id" | "kind" | "worker"> & Partial<Pick<JobRow, "run_id" | "object" | "company" | "metric" | "not_before" | "state">>;

/** Every method is bound to one tenant when the store is made; none takes a tenant id. */
export interface Store {
  tenantId: string;
  projects(): Promise<ProjectRow[]>;
  project(id: string): Promise<ProjectRow | null>;
  createProject(p: Pick<ProjectRow, "name" | "kind" | "source_type" | "target_type" | "access" | "options" | "created_by" | "cutover">): Promise<ProjectRow>;
  updateProject(id: string, patch: Partial<Omit<ProjectRow, "id" | "tenant_id" | "ref">>): Promise<void>;
  deleteProject(id: string): Promise<void>;
  systems(projectId: string): Promise<SystemRow[]>;
  saveSystem(projectId: string, role: SystemRole, patch: Partial<Pick<SystemRow, "product" | "config" | "secrets" | "status" | "message" | "checked_at" | "info">>): Promise<void>;
  bridge(projectId: string): Promise<BridgeRow | null>;
  /** Revokes the one before. */
  createBridge(projectId: string, tokenHash: string): Promise<BridgeRow>;
  updateBridge(id: string, patch: Partial<Pick<BridgeRow, "last_seen_at" | "version" | "machine" | "schema" | "revoked_at">>): Promise<void>;
  companies(projectId: string): Promise<CompanyRow[]>;
  /** Insert or replace by old_code. */
  saveCompanies(projectId: string, rows: CompanyMap[]): Promise<void>;
  objects(projectId: string): Promise<ObjectRow[]>;
  saveObject(projectId: string, object: ObjectId, patch: Partial<Pick<ObjectRow, "included" | "fields" | "columns" | "total" | "ready" | "waiting" | "loaded" | "failed" | "read_at" | "model" | "proposal" | "keep">>): Promise<void>;
  values(projectId: string, list?: ListId): Promise<ValueRow[]>;
  /** Insert or replace by (list, old_value). */
  saveValues(projectId: string, rows: Pick<ValueRow, "list" | "old_value" | "new_value" | "origin" | "used">[]): Promise<void>;
  targetValues(projectId: string, list?: ListId): Promise<TargetValueRow[]>;
  replaceTargetValues(projectId: string, list: ListId, rows: { value: string; label: string }[]): Promise<void>;
  /** Insert or replace by (object, old_company, old_key); state becomes "read", problems and data are cleared. */
  putRaw(projectId: string, object: ObjectId, rows: { old_company: string; old_key: string; title: string; raw: SourceRow }[]): Promise<void>;
  /** Removes the copied rows of one object and company. Rows already in the live system stay, so they are never sent there again. */
  clearRaw(projectId: string, object: ObjectId, oldCompany: string): Promise<void>;
  /** Rows stored since the last clearRaw and not checked yet, by key: two different rows with one key must not overwrite each other silently. */
  readRows(projectId: string, object: ObjectId, oldCompany: string, keys: string[]): Promise<Map<string, SourceRow>>;
  /** Pages in id order; `after` is the id of the last record of the page before. `search` looks in old_key and title. */
  records(projectId: string, q: { object: ObjectId; states?: RecordState[]; old_company?: string; new_company?: string; after?: string | null; limit: number; search?: string }): Promise<RecordRow[]>;
  recordsByIds(projectId: string, ids: string[]): Promise<RecordRow[]>;
  updateRecords(projectId: string, rows: (Pick<RecordRow, "id"> & Partial<Pick<RecordRow, "new_company" | "new_key" | "title" | "data" | "state" | "problems" | "loaded_run" | "live_run">>)[]): Promise<void>;
  countRecords(projectId: string, object: ObjectId): Promise<Record<RecordState, number>>;
  /** refId -> new key, for the refs that exist and are not skipped. A record not checked yet gives its old key. */
  lookupRefs(projectId: string, refs: RefKey[]): Promise<Map<string, string>>;
  runs(projectId: string): Promise<RunRow[]>;
  /** Throws { code: "running" } when another run of the project is still going. */
  createRun(projectId: string, p: { kind: RunKind; started_by: string | null }): Promise<RunRow>;
  updateRun(id: string, patch: Partial<Pick<RunRow, "status" | "finished_at" | "loaded" | "failed" | "message">>): Promise<void>;
  totals(projectId: string, runId: string | null): Promise<TotalRow[]>;
  /** Insert or replace by (run, metric, company). runId null = the control totals of the old system by OLD company (new_amount stays null). */
  saveTotals(projectId: string, runId: string | null, rows: Pick<TotalRow, "metric" | "company" | "old_amount" | "new_amount">[]): Promise<void>;
  addJobs(jobs: NewJob[]): Promise<void>;
  jobs(projectId: string, q?: { run_id?: string | null; status?: JobStatus[] }): Promise<JobRow[]>;
  /** The first unfinished job of the project in seq order, when it is due and belongs to this worker; leased for leaseSeconds. A job whose lease ran out is due again.
   *  Claiming adds 1 to `attempts`; the row returned shows the new count. Claiming a server job whose lease ran out also adds 1 to `state.cut`.
   *  Null: nothing to do for this worker now. Jobs run strictly one after another, except "poll": a poll that is not due lets no later job pass. */
  claimJob(projectId: string, worker: "server" | "bridge", leaseSeconds: number): Promise<JobRow | null>;
  /** status "queued" with not_before = try again then. */
  finishJob(id: string, patch: { status: JobStatus; message?: string | null; not_before?: string; state?: JobState }): Promise<void>;
  /** runId left out: every unfinished job. null: those that belong to no run. */
  stopJobs(projectId: string, runId?: string | null): Promise<void>;
  /** Projects of this tenant with unfinished server jobs. */
  projectsWithWork(): Promise<string[]>;
  /** Removes the copied rows, values, secrets and the bridge; keeps the project, its runs and totals as proof. */
  clearData(projectId: string): Promise<void>;
}

// ---- what the screens read -------------------------------------------------------------------------------------------------------------

export type Step = { id: "read" | "change" | "test" | "totals" | "live"; label: string; state: "done" | "current" | "todo" };
export type NextAction = {
  title: string; text: string;
  button: string | null;
  /** tab:<id> | object:<object>:<tab> | connect:<role> | bridge | upload | read | run | sign | final | none */
  action: string;
};
export type ObjectView = { id: ObjectId; label: string; group: GroupId; included: boolean; total: number; ready: number; waiting: number; loaded: number; failed: number; supported: boolean; /** Left out on purpose by a rule (only active customers move). Part of total. */ skipped?: number };
export type SystemView = { role: SystemRole; product: SourceType; config: SystemConfig; has_secret: boolean; status: SystemStatus; message: string | null };
export type RunView = Omit<RunRow, "tenant_id" | "project_id" | "started_by">;
export type ProjectListItem = Pick<ProjectRow, "id" | "ref" | "name" | "kind" | "source_type" | "target_type" | "stage" | "created_at"> & { total: number; ready: number };
export type WaitingItem = { list: ListId | null; object: ObjectId; field: string | null; value: string | null; label: string; count: number };
export type ProjectView = {
  project: Omit<ProjectRow, "tenant_id">;
  systems: SystemView[];
  bridge: { connected: boolean; last_seen_at: string | null; machine: string | null; version: string | null } | null;
  companies: CompanyMap[];
  objects: ObjectView[];
  waiting: WaitingItem[];
  steps: Step[]; next: NextAction;
  runs: RunView[];
  /** What runs now; null = idle. The screen calls `tick` every few seconds while this is set. */
  activity: { label: string; done: number; total: number } | null;
  problem: string | null;
  /** Things to look at that do not stop anything. */
  warnings: string[];
};
export type FieldView = FieldRule & { label: string; target_name: string | null; required: boolean; list: ListId | null };
export type ValueListView = { list: ListId; label: string; rows: { old_value: string; new_value: string | null; used: number }[]; options: { value: string; label: string }[] };
export type ObjectDetail = {
  object: ObjectView; fields: FieldView[]; source_columns: string[]; values: ValueListView[];
  model: { entity: string; read_at: string; fields: ModelField[] } | null;
  /** Whether the new system can give its field list for this object. */
  can_read_model: boolean;
  proposal: Proposal | null;
  keep: KeepRule | null;
};
export type RecordView = { id: string; key: string; title: string; old_company: string; new_company: string | null; new_key: string | null; state: RecordState; problems: Problem[]; rows: { label: string; old: Scalar; new: Scalar }[] };
export type TotalsLine = { metric: Metric; label: string; company: string; old_amount: number | null; new_amount: number | null; difference: number | null; match: boolean; object: ObjectId; /** The old system gives no separate total: old_amount is the sum of the records read. */ from_rows: boolean; /** The new system cannot give this total back: the user checks it and ticks it, and `match` is that tick. */ by_hand?: boolean };
export type TotalsView = { run: RunView | null; currency: string | null; rows: TotalsLine[]; can_sign: boolean; why_not: string | null };

// ---- bridge protocol -------------------------------------------------------------------------------------------------------------------
// The bridge program calls us, never the other way round. Header: Authorization: Bearer <token>. JSON bodies, optionally gzip (Content-Encoding).
export type BridgeHello = { version: string; machine: string };
export type BridgeJob = { id: string; sql: string; chunk: number };
/** wait: seconds before asking again when there is no job. */
export type BridgeNext = { job: BridgeJob | null; wait: number };
/** Dates are sent as ISO text, numbers as numbers, NULL as null. `seq` counts the chunks of one job from 1. An empty result still sends one chunk with done = true. */
export type BridgeRows = { job: string; seq: number; columns: string[]; rows: Scalar[][]; done: boolean; error?: string };

// ---- web addresses ---------------------------------------------------------------------------------------------------------------------
// All under /api/migration. Admin + feature flag unless marked. Errors: { error: string } with a 4xx/5xx status; 503 { error, needs_update: true } while the SQL has not run.
//
// GET    projects                               ProjectListItem[]
// POST   projects                               { name, kind, source_type, target_type, access, cutover?, copy? } -> { id }
//        copy: { from_project?: string; old_code, new_code, new_name, currency, objects: ("setup"|"master"|"balances")[], restart_numbers }
// GET    projects/:id                           ProjectView
// PATCH  projects/:id                           { name?, cutover? }
// DELETE projects/:id
// PUT    projects/:id/systems/:role             { url, directory_id, client_id, client_secret? } (blank secret = keep)
// POST   projects/:id/systems/:role/test        { ok, message }
// POST   projects/:id/bridge                    { token } shown once
// GET    projects/:id/bridge/program            the bridge script as a download
// PUT    projects/:id/companies                 { rows: CompanyMap[] }
// PATCH  projects/:id/objects/:object           { included?, fields?: FieldRule[] }
// GET    projects/:id/objects/:object           ObjectDetail
// GET    projects/:id/objects/:object/records   ?state=&after=&q=  -> { rows: RecordView[], next: string | null }
// GET    projects/:id/objects/:object/template  Excel template as a download
// POST   projects/:id/objects/:object/model     reads the field list from the new system -> ObjectDetail
// POST   projects/:id/objects/:object/propose   AI proposal from the columns read -> ObjectDetail
// PATCH  projects/:id/objects/:object/proposal  { approve?: string[], reject?: string[] } -> ObjectDetail
// PUT    projects/:id/objects/:object/keep      { keep: KeepRule | null } -> ObjectDetail
// POST   projects/:id/objects/:object/file      multipart: file, company -> { rows, columns }
// PUT    projects/:id/values                    { rows: { list, old_value, new_value }[] }
// POST   projects/:id/read | check | runs | stop | sign | final | clear        -> ProjectView
// Modules (modules/): GET projects/:id/modules, POST projects/:id/modules/files (multipart), DELETE projects/:id/modules/files/:file,
//   GET projects/:id/modules/:module, PUT .../:module/answers, and per step .../:module/steps/:step/(template|file|fields|propose|proposal|check|approve|tick|data|...)
//   see api/router.ts; the shapes are in modules/views.ts. 503 { needs_update } until 0284_dm_modules.sql has run.
// GET    projects/:id/totals                    TotalsView
// POST   projects/:id/tick                      does a slice of the waiting work, then ProjectView
// GET    cron                                   CRON_SECRET; a slice for every workspace
// POST   bridge/hello | bridge/next | bridge/rows      bridge token, no session
