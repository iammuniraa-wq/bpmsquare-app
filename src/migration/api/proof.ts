import type { OnlineClient, SystemRow } from "../contract";
import { OnlineError } from "../contract";
import { paced } from "../online/pace";
import { all } from "../online/odata";
import { insert, readKeys, update, type Target, type Written } from "../targets/fo/write";
import type { ApiDeps } from "./deps";
import { projectOf } from "./guard";
import { ApiError, readJson, str } from "./http";

// TEMPORARY (phase P2, removed in P7): proves on a test system that OData accepts a first write in the three shapes the cockpit meets.
// Every record written has a key that starts with ZZ-. It never touches an existing record: the third shape (parameters) is proved by a PATCH
// that sends one field the value it already has. The route is off unless the project's test system is connected, the project is not signed
// off, and the caller sends confirm: "write". The builder never calls it; the owner says when. UNVERIFIED: every set and field name below
// that is not in docs/design/migration-d365-facts.md (the lines' field list, and which field of CustomerParameters is harmless).

export type ProofShape = { shape: "list" | "header_lines" | "single"; set: string; ok: boolean; key: string; step: string; message: string | null; readBack: boolean; dropped: string[] };
export type ProofResult = { company: string; at: string; shapes: ProofShape[] };

const TERMS: Target = { set: "PaymentTerms", keys: ["Name"], scope: "co" };
const PROFILE: Target = { set: "CustomerPostingProfiles", keys: ["PostingProfile"], scope: "co" };
const PROFILE_LINE: Target = { set: "CustomerPostingProfileLines", keys: ["PostingProfile", "AccountCode", "AccountOrGroupNumber"], scope: "co" };
const PARAMETERS: Target = { set: "CustomerParameters", keys: [], scope: "co" };
export const PROOF_PREFIX = "ZZ-";

const say = (r: Written): string | null => (r.ok ? null : `${r.status}: ${r.message}`);

async function proveList(c: OnlineClient, company: string): Promise<ProofShape> {
  const rec = { Name: `${PROOF_PREFIX}T1`, Description: "Proof" };
  const w = await insert(c, TERMS, rec, company);
  const back = w.ok ? (await readKeys(c, TERMS, [rec], company)).size === 1 : false;
  return { shape: "list", set: TERMS.set, ok: w.ok && back, key: rec.Name, step: w.ok ? (back ? "inserted and read back" : "inserted, not found when read back") : "insert refused", message: say(w), readBack: back, dropped: w.dropped };
}

async function proveHeaderLines(c: OnlineClient, company: string): Promise<ProofShape> {
  const head = { PostingProfile: `${PROOF_PREFIX}P1`, Description: "Proof" };
  const h = await insert(c, PROFILE, head, company);
  if (!h.ok) return { shape: "header_lines", set: PROFILE.set, ok: false, key: head.PostingProfile, step: "header refused", message: say(h), readBack: false, dropped: h.dropped };
  // UNVERIFIED: AccountCode "All" and AccountOrGroupNumber (an account of the company) as the line of a posting profile; the proof reports what D365 says.
  const line = { PostingProfile: head.PostingProfile, AccountCode: "All", AccountOrGroupNumber: "", SummaryMainAccountIdDisplayValue: "" };
  const l = await insert(c, PROFILE_LINE, line, company);
  const back = (await readKeys(c, PROFILE, [head], company)).size === 1;
  return { shape: "header_lines", set: PROFILE.set, ok: l.ok && back, key: head.PostingProfile, step: l.ok ? "header and line inserted" : "header inserted, line refused", message: say(l), readBack: back, dropped: [...h.dropped, ...l.dropped] };
}

async function proveSingle(c: OnlineClient, company: string): Promise<ProofShape> {
  const rows = await all(c, `/data/CustomerParameters?cross-company=true&$filter=${encodeURIComponent(`dataAreaId eq '${company.replace(/'/g, "''")}'`)}&$top=1`);
  const row = rows[0];
  if (!row) return { shape: "single", set: PARAMETERS.set, ok: false, key: "", step: "no record to update", message: "The company has no CustomerParameters record.", readBack: false, dropped: [] };
  const field = Object.entries(row).find(([k, v]) => !k.startsWith("@") && k !== "dataAreaId" && typeof v === "string" && v !== "" && !/key|id$/i.test(k));
  if (!field) return { shape: "single", set: PARAMETERS.set, ok: false, key: "", step: "no field to send", message: "No text field with a value was found to send back unchanged.", readBack: false, dropped: [] };
  const w = await update(c, PARAMETERS, { dataAreaId: company, [field[0]]: field[1] as string }, [field[0]], company);
  return { shape: "single", set: PARAMETERS.set, ok: w.ok, key: field[0], step: w.ok ? `sent ${field[0]} its present value` : "update refused", message: say(w), readBack: w.ok, dropped: w.dropped };
}

export async function run(deps: ApiDeps, id: string, request: Request): Promise<ProofResult> {
  const p = await projectOf(deps.store, id);
  const b = await readJson(request);
  if (b.confirm !== "write") throw new ApiError(422, 'Send confirm: "write" to write into the test system');
  if (p.stage === "signed_off" || p.stage === "live" || p.stage === "cleared") throw new ApiError(409, "This migration is signed off; the proof is not allowed");
  if (p.target_type !== "fo") throw new ApiError(422, "The proof is for Finance and Operations only");
  const system = (await deps.store.systems(p.id)).find((s) => s.role === "target_test");
  if (!system || system.status !== "ok" || !system.secrets) throw new ApiError(409, "Connect and test the test system first");
  const company = str(b.company, "Company", { max: 20, required: true });
  if (!(system.info.companies ?? []).some((x) => x.code === company)) throw new ApiError(422, "That company is not in the test system");
  const client = paced(await deps.runner.client(system as SystemRow, { retryOn429: false })).client;
  try {
    const shapes = [await proveList(client, company), await proveHeaderLines(client, company), await proveSingle(client, company)];
    return { company, at: deps.now().toISOString(), shapes };
  } catch (e) {
    if (e instanceof OnlineError) throw new ApiError(e.status === 429 ? 429 : 502, e.status === 429 ? `D365 asks us to wait ${e.retryAfter ?? 30} seconds. Try again then.` : e.message);
    throw e;
  }
}
