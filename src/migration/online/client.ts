import { OnlineError } from "../contract";
import type { FetchLike, OnlineClient, OnlineProduct, SystemConfig, SystemSecrets } from "../contract";

// Signed-in HTTP client of one D365 system (app registration, client credentials). Nothing here knows BPMSquare; the caller passes a fetch
// that already guards the network (safeFetch in the host), this file adds the allow list on top.

const TOKEN_HOST = "login.microsoftonline.com";
const BC_HOST = "api.businesscentral.dynamics.com";
const TIMEOUT_MS = 60_000;
const RETRY_BUDGET_MS = 20_000;
const MAX_RETRIES = 3;
const MAX_MESSAGE = 300;

// F&O production, sandbox and regional forms (operations.eu, operations.uae, ...) and the older cloudax / axcloud hosts.
const FO_HOST = /^(?:[a-z0-9-]+\.)+(?:operations(?:\.[a-z0-9-]+)?|cloudax|axcloud)\.dynamics\.com$/;
const BLOB_HOST = /^[a-z0-9]+\.blob\.core\.windows\.net$/;
const DIRECTORY = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;
const BC_ENV = /^[A-Za-z0-9_-]{1,64}$/;

export const hostAllowed = (product: OnlineProduct, host: string): boolean => (product === "fo" ? FO_HOST.test(host.toLowerCase()) : host.toLowerCase() === BC_HOST);

/** The reason a connection cannot work, as one sentence, or null when it looks usable. Nothing is called. */
export function checkConfig(product: OnlineProduct, config: SystemConfig): string | null {
  if (!config.directory_id || !DIRECTORY.test(config.directory_id.trim())) return "The directory is not valid. Use the directory id or its domain.";
  if (!config.client_id?.trim()) return "The application id is missing.";
  const url = (config.url ?? "").trim();
  if (!url) return product === "fo" ? "The address is missing." : "The environment name is missing.";
  if (product === "fo") {
    let host: string;
    try { host = new URL(url).hostname; } catch { return "The address is not valid. Use https://<name>.operations.dynamics.com."; }
    if (!url.toLowerCase().startsWith("https://")) return "The address must start with https://.";
    if (!hostAllowed("fo", host)) return "This is not a Finance & Operations address (…operations.dynamics.com).";
    return null;
  }
  return BC_ENV.test(url) ? null : "The environment name is not valid, for example Production or Sandbox.";
}

/** The base address the client uses for a system. */
export function baseFor(product: OnlineProduct, config: SystemConfig): string {
  const url = (config.url ?? "").trim();
  return product === "fo" ? new URL(url).origin : `https://${BC_HOST}/v2.0/${url}`;
}

/** The scope of the token: the resource of the system plus /.default. */
export const scopeFor = (product: OnlineProduct, config: SystemConfig): string =>
  `${product === "fo" ? new URL((config.url ?? "").trim()).origin : `https://${BC_HOST}`}/.default`;

const clean = (text: string, secrets: string[]): string => {
  let t = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer ***").replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.?[A-Za-z0-9_-]*/g, "***");
  for (const s of secrets) if (s.length > 3) t = t.split(s).join("***");
  t = t.replace(/\s+/g, " ").trim();
  return t.length > MAX_MESSAGE ? `${t.slice(0, MAX_MESSAGE - 1)}…` : t;
};

type ErrNode = { message?: unknown; Message?: unknown; innererror?: ErrNode; internalexception?: ErrNode; error_description?: unknown };
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** One readable line out of a D365 error body: the inner message first, then the outer one. */
export function errorLine(body: string, status: number, secrets: string[] = []): string {
  let found = "";
  try {
    const j = JSON.parse(body) as { error?: ErrNode | string; error_description?: unknown; Message?: unknown; message?: unknown };
    const e = j.error;
    if (typeof e === "object" && e) {
      let inner: ErrNode | undefined = e.innererror ?? e.internalexception;
      let deepest = "";
      for (let i = 0; inner && i < 6; i += 1) {
        deepest = str(inner.message) || str(inner.Message) || deepest;
        inner = inner.internalexception ?? inner.innererror;
      }
      found = deepest || str(e.message) || str(e.Message);
    } else {
      found = str(j.error_description) || str(j.message) || str(j.Message) || (typeof e === "string" ? e : "");
    }
  } catch {
    found = body.trim().startsWith("<") ? "" : body;
  }
  return clean(found || `The system answered with status ${status}.`, secrets);
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const retryAfterMs = (res: Response): number | null => {
  const v = res.headers.get("retry-after");
  if (!v) return null;
  const s = Number(v);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const d = Date.parse(v);
  return Number.isNaN(d) ? null : Math.max(0, d - Date.now());
};

export type ClientParams = {
  product: OnlineProduct;
  config: SystemConfig;
  secrets: SystemSecrets;
  fetch: FetchLike;
  now?: () => Date;
  /** Tests only. */
  sleep?: (ms: number) => Promise<void>;
  retryBudgetMs?: number;
  /** false for a paced client: a 429 is not retried here but handed to the pacer with the Retry-After it carried. Default true. */
  retryOn429?: boolean;
};

export async function createOnlineClient(p: ClientParams): Promise<OnlineClient> {
  const problem = checkConfig(p.product, p.config);
  if (problem) throw new OnlineError(problem, 400);
  const secret = p.secrets.client_secret;
  if (!secret) throw new OnlineError("The application secret is missing.", 400);
  const base = baseFor(p.product, p.config);
  const origin = new URL(base).origin;
  const now = p.now ?? (() => new Date());
  const sleep = p.sleep ?? wait;
  const budget = p.retryBudgetMs ?? RETRY_BUDGET_MS;
  const hidden = [secret];
  let token: { value: string; until: number } | null = null;

  const send = async (url: string, init: RequestInit): Promise<Response> => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      return await p.fetch(url, { ...init, signal: ctl.signal, redirect: "manual" });
    } catch (e) {
      const aborted = ctl.signal.aborted;
      throw new OnlineError(aborted ? "The system did not answer within 60 seconds." : `The system could not be reached: ${clean(e instanceof Error ? e.message : "network error", hidden)}`, 0, true);
    } finally {
      clearTimeout(timer);
    }
  };

  const signIn = async (): Promise<string> => {
    const url = `https://${TOKEN_HOST}/${encodeURIComponent(p.config.directory_id!.trim())}/oauth2/v2.0/token`;
    const body = new URLSearchParams({ grant_type: "client_credentials", client_id: p.config.client_id!.trim(), client_secret: secret, scope: scopeFor(p.product, p.config) });
    const res = await send(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: body.toString() });
    const text = await res.text();
    if (!res.ok) throw new OnlineError(`Sign-in failed: ${errorLine(text, res.status, hidden)}`, res.status, res.status === 429 || res.status >= 500);
    let j: { access_token?: string; expires_in?: number | string };
    try { j = JSON.parse(text) as typeof j; } catch { throw new OnlineError("Sign-in failed: the answer was not understood.", res.status); }
    if (!j.access_token) throw new OnlineError("Sign-in failed: no token was returned.", res.status);
    const secs = Number(j.expires_in) || 3600;
    hidden.push(j.access_token);
    token = { value: j.access_token, until: now().getTime() + Math.max(0, secs - 120) * 1000 };
    return token.value;
  };
  const bearer = async (): Promise<string> => (token && now().getTime() < token.until ? token.value : signIn());

  const absolute = (path: string, signed: boolean): string => {
    const url = /^https:\/\//i.test(path) ? path : `${base}${path.startsWith("/") ? "" : "/"}${path}`;
    let u: URL;
    try { u = new URL(url); } catch { throw new OnlineError("The address is not valid.", 400); }
    if (u.protocol !== "https:") throw new OnlineError("Only https addresses are used.", 400);
    const ok = signed ? BLOB_HOST.test(u.hostname.toLowerCase()) : u.origin === origin;
    if (!ok) throw new OnlineError(`The address ${u.hostname} is not allowed.`, 400);
    return u.toString();
  };

  // One call with sign-in, one re-sign-in after a 401, and small retries for 429 and 5xx inside the time limit.
  const call = async (path: string, init: RequestInit & { headers: Record<string, string> }, signed: boolean): Promise<Response> => {
    const url = absolute(path, signed);
    const started = now().getTime();
    let resigned = false;
    for (let attempt = 0; ; attempt += 1) {
      const headers = { ...init.headers };
      if (!signed) headers.authorization = `Bearer ${await bearer()}`;
      const res = await send(url, { ...init, headers });
      if (res.ok) return res;
      if (res.status === 401 && !signed && !resigned) { resigned = true; token = null; continue; }
      const retryable = res.status === 429 || res.status === 408 || res.status >= 500;
      if (res.status >= 300 && res.status < 400) throw new OnlineError("The system answered with a redirect, which is not followed.", res.status);
      const text = await res.text();
      const message = errorLine(text, res.status, hidden);
      if (res.status === 429 && p.retryOn429 === false) {
        const ms = retryAfterMs(res);
        throw new OnlineError(message, 429, true, ms === null ? undefined : Math.ceil(ms / 1000));
      }
      if (retryable && attempt < MAX_RETRIES) {
        const delay = retryAfterMs(res) ?? 1000 * 2 ** attempt;
        if (now().getTime() - started + delay <= budget) { await sleep(delay); continue; }
      }
      const ms = res.status === 429 ? retryAfterMs(res) : null;
      throw new OnlineError(message, res.status, retryable, ms === null ? undefined : Math.ceil(ms / 1000));
    }
  };

  const json = async <T>(res: Response): Promise<T> => {
    const text = await res.text();
    if (!text.trim()) return undefined as T;
    try { return JSON.parse(text) as T; } catch { throw new OnlineError("The answer of the system was not understood.", res.status); }
  };
  const jsonHeaders = (extra?: Record<string, string>): Record<string, string> => ({ accept: "application/json", ...extra });
  const withBody = (method: string, body: unknown, extra?: Record<string, string>): RequestInit & { headers: Record<string, string> } => ({
    method, headers: jsonHeaders({ "content-type": "application/json", ...extra }), body: body === undefined ? undefined : JSON.stringify(body),
  });

  await signIn();
  return {
    product: p.product,
    base,
    get: async <T>(path: string) => json<T>(await call(path, { method: "GET", headers: jsonHeaders() }, false)),
    post: async <T>(path: string, body?: unknown, headers?: Record<string, string>) => json<T>(await call(path, withBody("POST", body, headers), false)),
    patch: async <T>(path: string, body: unknown, headers?: Record<string, string>) => json<T>(await call(path, withBody("PATCH", body, headers), false)),
    putBytes: async (url, bytes, o) => {
      await call(url, { method: o.method ?? "PUT", headers: { "content-type": o.contentType, ...o.headers }, body: bytes as unknown as BodyInit }, o.signed);
    },
    getBytes: async (url, o) => new Uint8Array(await (await call(url, { method: "GET", headers: {} }, o.signed)).arrayBuffer()),
  };
}
