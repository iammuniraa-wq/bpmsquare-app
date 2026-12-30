import { zatcaEnv, type ZatcaEnvironment } from "./env";
import type { ZatcaMessage } from "./types";

// The six ZATCA calls (design 3.2), checked against ZATCA's own OpenAPI files (docs/design/zatca-oas/) and live on the
// Developer Portal sandbox (S0). The host is a constant per environment (env.ts), never typed by a tenant, so no SSRF
// guard is needed; redirects are still refused (a 303 is read as an answer, not followed). Errors never carry the token,
// the secret, the Authorization header or the OTP.

export type ZatcaOp = "compliance_csid" | "compliance_check" | "production_csid" | "renew_csid" | "clearance" | "reporting";

export type ApiAnswer = {
  op: ZatcaOp;
  /** 0 = no answer (timeout or network). */
  status: number;
  body: Record<string, unknown> | null;
  ms: number;
  /** Network or timeout problem, in plain words. */
  networkError?: string;
};

export type Credentials = { token: string; secret: string };

export type ApiOptions = {
  timeoutMs?: number;
  /** Replaced in tests; the real fetch otherwise. */
  fetchImpl?: typeof fetch;
  language?: "en" | "ar";
};

const PATHS: Record<ZatcaOp, { method: "POST" | "PATCH"; path: string }> = {
  compliance_csid: { method: "POST", path: "/compliance" },
  compliance_check: { method: "POST", path: "/compliance/invoices" },
  production_csid: { method: "POST", path: "/production/csids" },
  renew_csid: { method: "PATCH", path: "/production/csids" },
  clearance: { method: "POST", path: "/invoices/clearance/single" },
  reporting: { method: "POST", path: "/invoices/reporting/single" },
};

export const basicAuth = (c: Credentials) => `Basic ${Buffer.from(`${c.token}:${c.secret}`).toString("base64")}`;

export async function zatcaCall(env: ZatcaEnvironment, op: ZatcaOp, a: { body: unknown; otp?: string; auth?: Credentials; clearanceStatus?: "0" | "1" }, opts: ApiOptions = {}): Promise<ApiAnswer> {
  const { method, path } = PATHS[op];
  const headers: Record<string, string> = {
    "Accept-Version": "V2",
    "Content-Type": "application/json",
    Accept: "application/json",
    "Accept-Language": opts.language ?? "en",
  };
  if (a.otp) headers.OTP = a.otp;
  if (a.auth) headers.Authorization = basicAuth(a.auth);
  if (a.clearanceStatus) headers["Clearance-Status"] = a.clearanceStatus;
  const t0 = Date.now();
  try {
    const res = await (opts.fetchImpl ?? fetch)(`${zatcaEnv(env).baseUrl}${path}`, {
      method,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      body: JSON.stringify(a.body),
    });
    const text = await res.text();
    let body: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(text);
      body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      body = text ? { message: text.slice(0, 500) } : null;
    }
    return { op, status: res.status, body, ms: Date.now() - t0 };
  } catch (e) {
    const name = (e as Error)?.name;
    const networkError = name === "TimeoutError" || name === "AbortError" ? "ZATCA did not answer in time." : "ZATCA could not be reached.";
    return { op, status: 0, body: null, ms: Date.now() - t0, networkError };
  }
}

const asMessages = (v: unknown): ZatcaMessage[] =>
  Array.isArray(v)
    ? v.filter((m) => m && typeof m === "object").map((m) => {
      const r = m as Record<string, unknown>;
      return { type: typeof r.type === "string" ? r.type : undefined, code: typeof r.code === "string" ? r.code : null, category: typeof r.category === "string" ? r.category : null, message: String(r.message ?? "").trim(), status: typeof r.status === "string" ? r.status : undefined };
    })
    : [];

export type Validation = { status: string | null; warnings: ZatcaMessage[]; errors: ZatcaMessage[]; info: ZatcaMessage[] };

export function readValidation(body: Record<string, unknown> | null): Validation {
  const v = (body?.validationResults ?? null) as Record<string, unknown> | null;
  const errors = asMessages(v?.errorMessages);
  // A 400 without validationResults still carries a reason (e.g. {"code": "Invalid-CSR", "message": ...} or {"errors": [...]}).
  if (!v && body) {
    const list = asMessages(body.errors);
    if (list.length) errors.push(...list);
    else if (typeof body.message === "string" && body.message) errors.push({ code: typeof body.code === "string" ? body.code : null, message: body.message });
  }
  return { status: typeof v?.status === "string" ? v.status : null, warnings: asMessages(v?.warningMessages), errors, info: asMessages(v?.infoMessages) };
}

export type CsidAnswer = { requestId: string | null; token: string; secret: string; disposition: string | null };

export function readCsid(body: Record<string, unknown> | null): CsidAnswer | null {
  const token = body?.binarySecurityToken;
  const secret = body?.secret;
  if (typeof token !== "string" || typeof secret !== "string" || !token || !secret) return null;
  const id = body?.requestID;
  return { requestId: id == null ? null : String(id), token, secret, disposition: typeof body?.dispositionMessage === "string" ? body.dispositionMessage : null };
}

/** The API body of a document call. */
export const documentBody = (d: { invoiceHash: string; uuid: string; xml: string }) => ({
  invoiceHash: d.invoiceHash,
  uuid: d.uuid,
  invoice: Buffer.from(d.xml, "utf8").toString("base64"),
});
