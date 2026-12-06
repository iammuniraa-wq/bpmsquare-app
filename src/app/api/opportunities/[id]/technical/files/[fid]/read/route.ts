import { NextResponse, type NextRequest } from "next/server";
import { tenantHasFeature } from "@/lib/tenant";
import { AiError, aiConfigured, allowanceFor, askStructuredMetered } from "@/lib/ai/structured";
import { OVER_BUDGET_MESSAGE, resolveMonthlyBudget } from "@/lib/ai/usageCap";
import { dayStartIso } from "@/lib/analysis/budget";
import { readAllPages } from "@/lib/pagedRead";
import { isOwnStoragePath } from "@/lib/storagePath";
import { PENDING_TECHNICAL, isMissingSchema, loadSetup, logBidChange, openBidRequest } from "@/lib/tender/technical/gate";
import { BID_BUCKET, BID_LIMITS, type BidAction, type BidFile } from "@/lib/tender/technical/types";
import { BUSY_MESSAGE, CONSENT_MESSAGE, DAILY_CAP_MESSAGE, NOTE, READING_NOTE, READ_LIMITS, READ_SURFACE } from "@/lib/tender/technical/ai/limits";
import { clip, newSuggestions } from "@/lib/tender/technical/ai/parse";
import { docKind, listedWithoutReading, prepareFile } from "@/lib/tender/technical/ai/prepare";
import { READ_SYSTEM, readSchema } from "@/lib/tender/technical/ai/prompt";
import { UnreadableAnswer, runReading } from "@/lib/tender/technical/ai/run";

// POST /api/opportunities/[id]/technical/files/[fid]/read -> { file, actions }: AI reads ONE client document of a tender.
// Order: the technical-bid door, the migration, ai_assistant and a key, the tender's own permission for AI reading, the file (this
// workspace, this deal, a client file, a path under both), the monthly allowance and the daily cap, a claim on the file, and only then
// the download and the model. The AI writes `suggested` lines, a summary and a hint. It sets no owner, accepts nothing, sends nothing,
// and there is no tool it can call. A file that will not be sent is `listed`; one that cannot be read is `failed`; a refusal of the
// allowance or a service that is busy or unreachable leaves the file as it was, so it can simply be read again.
export const maxDuration = 300;

const FILE_COLUMNS = "id, opportunity_id, kind, requirement_id, name, doc_type, addendum_no, mime, size_bytes, pages, state, state_note, summary, ask_hint, created_at";
const ACTION_COLUMNS = "id, opportunity_id, kind, title, detail, status, owner_user_id, department, due_date, points, mandatory, source_file_id, source_page, source_quote, source_checked, requirement_id, created_via, created_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RETRY_MESSAGE = "The file could not be read right now. Try again.";

type FileRow = BidFile & { storage_path: string; updated_at: string };

const fail = (error: string, status: number, code?: string) => NextResponse.json({ error, ...(code ? { code } : {}) }, { status });
const dbFail = (error: { code?: string; message: string }) => {
  if (isMissingSchema(error)) return fail(PENDING_TECHNICAL, 503);
  console.error("tender bid read:", error.message);
  return fail(RETRY_MESSAGE, 500);
};

/** The short reason a person reads on the file. Never the error itself. */
function failureNote(e: unknown): string {
  const message = e instanceof Error ? e.message : "";
  if (/declined/i.test(message)) return "The AI declined to read this document";
  if (/too long/i.test(message)) return "Too long to read in one go: split it";
  if (e instanceof UnreadableAnswer || /answer could not be read/i.test(message)) return "The AI's answer could not be read";
  return "The AI service could not read this file";
}

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string; fid: string }> }) {
  const { id, fid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return fail(gate.error, gate.status);
  const { admin, supabase, tenantId, userId, opp } = gate.req;

  const { setup, pending } = await loadSetup(admin, tenantId, opp.id);
  if (pending) return fail(PENDING_TECHNICAL, 503);
  if (!(await tenantHasFeature(supabase, tenantId, "ai_assistant"))) return fail("Not found", 404);
  if (!aiConfigured()) return fail("AI is not set up for this workspace.", 503, "not_configured");
  if (setup?.ai_reading !== true) return fail(CONSENT_MESSAGE, 403, "ai_reading_off");

  if (!UUID.test(fid)) return fail("Not found", 404);
  const found = await admin.from("tender_bid_files").select(`${FILE_COLUMNS}, storage_path, updated_at`).eq("id", fid).eq("tenant_id", tenantId).eq("opportunity_id", opp.id).maybeSingle();
  if (found.error) return dbFail(found.error);
  const row = found.data as unknown as FileRow | null;
  if (!row) return fail("Not found", 404);
  if (row.kind !== "client") return fail("Only documents from the client are read.", 422);
  if (row.state === "uploading") return fail("This file is still uploading.", 409);
  if (row.state === "duplicate") return fail("This file is a duplicate. Read the first copy instead.", 409);
  if (!isOwnStoragePath(row.storage_path, tenantId, opp.id)) return fail("Not found", 404);
  if (row.state_note === READING_NOTE && Date.now() - Date.parse(row.updated_at) < READ_LIMITS.claimStaleMs) return fail(BUSY_MESSAGE, 409, "busy");

  const tenant = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  const config = (tenant.data as { config?: { ai_assistant?: { monthly_token_budget?: unknown } } } | null)?.config;
  const budget = resolveMonthlyBudget(config?.ai_assistant?.monthly_token_budget);
  try {
    if (!(await allowanceFor(tenantId, budget)).allowed) return fail(OVER_BUDGET_MESSAGE, 429, "over_budget");
  } catch (e) {
    console.error("tender bid read allowance:", e);
    return fail(RETRY_MESSAGE, 500);
  }
  const today = await admin.from("ai_usage_log").select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId).eq("surface", READ_SURFACE).eq("study_id", opp.id).gte("created_at", dayStartIso(new Date()));
  if (today.error && !isMissingSchema(today.error)) return fail(RETRY_MESSAGE, 500);
  if ((today.count ?? 0) >= READ_LIMITS.callsPerDealPerDay) return fail(DAILY_CAP_MESSAGE, 429, "daily_cap");

  // Compare-and-swap on updated_at: of two requests that read the same row, one gets it.
  const claim = await admin.from("tender_bid_files").update({ state_note: READING_NOTE, updated_at: new Date().toISOString() })
    .eq("id", fid).eq("tenant_id", tenantId).eq("opportunity_id", opp.id).eq("updated_at", row.updated_at).select("id");
  if (claim.error) return dbFail(claim.error);
  if (!((claim.data ?? []) as unknown[]).length) return fail(BUSY_MESSAGE, 409, "busy");

  const saveFile = async (patch: Record<string, unknown>): Promise<BidFile | null> => {
    const saved = await admin.from("tender_bid_files").update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", fid).eq("tenant_id", tenantId).eq("opportunity_id", opp.id).select(FILE_COLUMNS).maybeSingle();
    if (saved.error || !saved.data) return null;
    const f = saved.data as unknown as BidFile;
    return { ...f, size_bytes: Number(f.size_bytes) };
  };
  const release = () => saveFile({ state_note: row.state_note === READING_NOTE ? null : row.state_note });
  const answer = async (patch: Record<string, unknown>, actions: BidAction[] = []) => {
    const file = await saveFile(patch);
    return file ? NextResponse.json({ file, actions }) : fail(RETRY_MESSAGE, 500);
  };
  // A file that was read before stays read when a second attempt fails: its summary and lines are still there.
  const notRead = async (state: "listed" | "failed", note: string, pages: number | null) => {
    if (row.state !== "read") return answer({ state, state_note: note, pages: pages ?? row.pages });
    await release();
    return fail(note, 422);
  };

  try {
    const kind = docKind(row.name, row.mime);
    const early = listedWithoutReading(kind, Number(row.size_bytes));
    if (early) return await notRead("listed", early, null);

    const download = await admin.storage.from(BID_BUCKET).download(row.storage_path);
    if (download.error || !download.data) return await notRead("failed", NOTE.unopened, null);
    const prepared = await prepareFile(row.name, kind, new Uint8Array(await download.data.arrayBuffer()));
    if (prepared.outcome !== "send") return await notRead(prepared.outcome, prepared.note, prepared.pages);

    // The departments of the active employees, as the workspace screen offers them (people.ts).
    const staff = await admin.from("employees").select("department").eq("tenant_id", tenantId).eq("status", "active").limit(1000);
    const departments = [...new Map(((staff.data ?? []) as { department: string | null }[])
      .map((e) => clip(e.department?.replace(/\s+/g, " "), 80))
      .filter((d): d is string => !!d)
      .map((d) => [d.toLowerCase(), d])).values()].sort().slice(0, READ_LIMITS.maxDepartments);

    let result;
    try {
      result = await runReading(
        (prompt, blocks) => askStructuredMetered({
          tenantId, userId, surface: READ_SURFACE, studyId: opp.id, budget,
          system: READ_SYSTEM, prompt, schema: readSchema(), effort: "medium", maxTokens: READ_LIMITS.maxTokens, extra: blocks,
        }),
        prepared.parts,
        { departments, pages: prepared.pages },
      );
    } catch (e) {
      // Over the allowance, busy, unreachable or not set up: nothing is wrong with the file.
      if (e instanceof AiError && e.status !== 422) {
        await release();
        return fail(e.message, e.status, e.code === "failed" ? undefined : e.code);
      }
      if (!(e instanceof AiError) && !(e instanceof UnreadableAnswer)) throw e;
      return await notRead("failed", failureNote(e), prepared.pages);
    }
    const { reading, partsRead, partsTotal } = result;

    const [decided, previous, total] = await Promise.all([
      readAllPages<{ kind: string; title: string }>((from, to) => admin.from("tender_bid_actions").select("kind, title").eq("tenant_id", tenantId).eq("opportunity_id", opp.id).in("status", ["open", "done", "dismissed"]).order("id").range(from, to)),
      admin.from("tender_bid_actions").select("id").eq("tenant_id", tenantId).eq("opportunity_id", opp.id).eq("source_file_id", fid).eq("status", "suggested").eq("created_via", "ai"),
      admin.from("tender_bid_actions").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("opportunity_id", opp.id),
    ]);
    const readError = decided.error ?? previous.error ?? total.error;
    if (readError) {
      await release();
      return dbFail(readError);
    }
    const oldIds = ((previous.data ?? []) as { id: string }[]).map((a) => a.id);

    const perFile = newSuggestions(reading.items, decided.data ?? []);
    const room = Math.max(0, BID_LIMITS.actions - ((total.count ?? 0) - oldIds.length));
    const kept = perFile.items.slice(0, room);

    // New lines first, old ones after: a failed insert must not leave the file with nothing.
    let actions: BidAction[] = [];
    if (kept.length) {
      const inserted = await admin.from("tender_bid_actions")
        .insert(kept.map((item) => ({ ...item, tenant_id: tenantId, opportunity_id: opp.id, source_file_id: fid, status: "suggested", created_via: "ai", created_by: userId })))
        .select(ACTION_COLUMNS);
      if (inserted.error) {
        await release();
        return dbFail(inserted.error);
      }
      actions = ((inserted.data ?? []) as unknown as BidAction[]).map((a) => ({ ...a, points: a.points == null ? null : Number(a.points) }));
    }
    if (oldIds.length) {
      const removed = await admin.from("tender_bid_actions").delete().eq("tenant_id", tenantId).eq("opportunity_id", opp.id).eq("source_file_id", fid).eq("status", "suggested").eq("created_via", "ai").in("id", oldIds);
      if (removed.error) console.error("tender bid read, old suggestions:", removed.error.message);
    }

    const notes = [
      partsRead < partsTotal ? `Read in part: ${partsRead} of ${partsTotal} parts of the text. Open the file for the rest.` : prepared.note,
      perFile.over ? `Only the first ${READ_LIMITS.itemsPerFile} points are listed.` : null,
      kept.length < perFile.items.length ? `This tender is at its limit of ${BID_LIMITS.actions} lines.` : null,
    ].filter(Boolean).join(" ");

    const response = await answer({
      state: "read",
      // A type a person typed is theirs.
      doc_type: row.doc_type ?? reading.doc_type,
      summary: reading.summary,
      ask_hint: reading.ask_hint,
      pages: prepared.pages,
      state_note: clip(notes, 300),
    }, actions);
    await logBidChange(gate.req, [{ field: "AI reading", from: null, to: `${row.name}: ${actions.length} ${actions.length === 1 ? "suggestion" : "suggestions"}` }]).catch((e) => console.error("tender bid read history:", e));
    return response;
  } catch (e) {
    console.error("tender bid read failed:", e);
    await release();
    return fail(RETRY_MESSAGE, 500);
  }
}
