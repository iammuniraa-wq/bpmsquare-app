// Shapes of the Quality module (migration 0291). Templates and results are data: a workspace edits them, no code knows one client's form.

export const QUALITY_STAGES = ["material_in", "pre_pour", "stressing", "casting", "demould", "before_delivery", "at_site", "other"] as const;
export type QualityStage = (typeof QUALITY_STAGES)[number];

export const ITEM_KINDS = ["ok", "measure", "number", "text", "choice", "date", "time", "photo"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export type Bound =
  | { mode: "range"; min?: number; max?: number; minFrom?: string; maxFrom?: string }
  | { mode: "nominal"; nominal?: number; nominalFrom?: string; tol: number; tolKind: "abs" | "pct" };

export type TemplateItem = {
  id: string;
  label: string;
  kind: ItemKind;
  /** Default "check". Ignored inside a repeating section: rows are check-level. */
  per?: "subject" | "check";
  /** Default true for ok and measure, false for the rest. */
  required?: boolean;
  /** kind "ok": is "N/A" offered (default true). */
  na?: boolean;
  unit?: string;
  bound?: Bound;
  options?: string[];
  hint?: string;
};
export type SectionRule = { kind: "mean_within"; item: string; nominalFrom: string; pct: number };
export type TemplateSection = {
  id: string;
  title: string;
  repeat?: { label: string; min: number; max: number; start: number };
  items: TemplateItem[];
  rules?: SectionRule[];
};
/** external = a person outside the workspace (contractor, consultant). */
export type SignoffRole = { id: string; label: string; external?: boolean };
export type TemplateDef = { sections: TemplateSection[]; signoffs: SignoffRole[] };

export type Answer = { v: "ok" | "nok" | "na" | number | string | null; note?: string };
export type CheckResult = {
  check?: Record<string, Answer>;
  subjects?: Record<string, Record<string, Answer>>;
  rows?: Record<string, Record<string, Answer>[]>;
};
/** External role: `name` is the outside person's typed name, `user_id` the member who recorded it. */
export type Signoff = { role_id: string; label: string; external: boolean; user_id: string; name: string; at: string; file_id: string | null };

export type RfiAnswer = { code: string; label: string; accepts: boolean; comment: string | null; name: string | null; position: string | null; date: string; recorded_by: string; file_id: string | null };
export type Rfi = {
  no: string;
  discipline: string | null;
  work: string;
  reference_docs: string | null;
  location: string | null;
  inspection_at: string | null;
  to: string[];
  to_name: string | null;
  sent_at: string;
  sent_by: string;
  redirected: boolean;
  answer?: RfiAnswer;
};

export const CHECK_STATUSES = ["draft", "in_review", "done", "cancelled"] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];
export const CHECK_OUTCOMES = ["pass", "pass_comments", "fail"] as const;
export type CheckOutcome = (typeof CHECK_OUTCOMES)[number];
export const RFI_STATUSES = ["none", "requested", "accepted", "refused"] as const;
export type RfiStatus = (typeof RFI_STATUSES)[number];
export const SOURCE_TYPES = ["manual", "plan", "ncr", "recheck"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export type SampleStatus = "open" | "passed" | "failed" | "cancelled";
export type Specimen = "cylinder" | "cube";

export const NCR_STATUSES = ["open", "in_approval", "closed", "cancelled"] as const;
export type NcrStatus = (typeof NCR_STATUSES)[number];
export const DISPOSITIONS = ["scrap", "rework", "concession", "return"] as const;
export type Disposition = (typeof DISPOSITIONS)[number];

export type ApprovalStep = {
  step: number;
  label: string;
  user_ids: string[];
  decision: "approved" | "rejected" | null;
  decided_by: string | null;
  decided_name: string | null;
  decided_at: string | null;
  comment: string | null;
};

export type ChainStep = { label: string; user_ids?: string[] };
export type RfiCode = { code: string; label: string; accepts: boolean };
export type QualitySettings = {
  stages: QualityStage[];
  holdOnFailedTest: boolean;
  ncrChain: ChainStep[];
  rfiCodes: RfiCode[];
  departments: string[];
  causes: string[];
};

export type OwnerType = "check" | "sample" | "ncr";

export const LIMITS = {
  sections: 20,
  items: 150,
  signoffs: 6,
  rows: 60,
  subjects: 20,
  files: 30,
  note: 500,
  comment: 2000,
} as const;
