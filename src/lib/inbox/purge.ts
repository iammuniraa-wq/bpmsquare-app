import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ATTACHMENT_BUCKET, isMissingRelation } from "./server";
import { runPerTenant, softDeadline } from "@/lib/cron/perTenant";
import { readAllPages } from "@/lib/pagedRead";
import { isOwnStoragePath } from "@/lib/storagePath";

// Retention (owner decisions 2026-10-24). A message past its expires_at (received + 90 days, or converted + 30 days)
// loses its body, its snippet and its files; a stub row stays: id, sender, subject, when it came and the record it
// became. The files copied onto a record at conversion are different objects in a different folder and are never
// touched here, which is the whole point of copying them.

/** The most messages of one workspace taken in one pass. */
export const PURGE_BATCH = 500;
/** Ids travel in the request URL: this many at a time. */
const ID_CHUNK = 100;
const BUDGET_MS = 100_000;
const TENANT_MS = 30_000;

/** A storage path may be removed only if it sits in this message's own folder in this workspace. */
export const ownsPath = (tenantId: string, emailId: string, path: string) => isOwnStoragePath(path, tenantId, "inbox", emailId);

/** One workspace's turn: up to PURGE_BATCH expired messages, a chunk at a time. */
async function purgeTenant(admin: SupabaseClient, tenantId: string, now: string, limit: number, deadline: number): Promise<{ emails: number; files: number; pending?: boolean }> {
  const { data, error } = await admin.from("inbound_emails").select("id").eq("tenant_id", tenantId)
    .is("purged_at", null).lte("expires_at", now).order("expires_at", { ascending: true }).limit(limit);
  if (error) {
    if (isMissingRelation(error)) return { emails: 0, files: 0, pending: true };
    throw new Error(error.message);
  }
  const all = ((data ?? []) as { id: string }[]).map((r) => r.id);

  let emails = 0;
  let files = 0;
  for (let from = 0; from < all.length && Date.now() < deadline; from += ID_CHUNK) {
    const ids = all.slice(from, from + ID_CHUNK);
    const { data: atts, error: attError } = await readAllPages<{ id: string; email_id: string; storage_path: string }>((a, b) =>
      admin.from("inbound_email_attachments").select("id, email_id, storage_path").eq("tenant_id", tenantId).in("email_id", ids).order("id").range(a, b));
    // Without the list the rows must stay: deleting them would leave the files with nothing pointing at them.
    if (attError) throw new Error(attError.message);
    const list = (atts ?? []).filter((a) => ownsPath(tenantId, a.email_id, a.storage_path));
    for (let i = 0; i < list.length; i += ID_CHUNK) {
      const chunk = list.slice(i, i + ID_CHUNK);
      const { error: rmErr } = await admin.storage.from(ATTACHMENT_BUCKET).remove(chunk.map((a) => a.storage_path));
      if (rmErr) console.error("[inbox] purge could not remove files", rmErr.message);
    }
    await admin.from("inbound_email_attachments").delete().eq("tenant_id", tenantId).in("email_id", ids);
    files += list.length;
    const { error: upErr } = await admin.from("inbound_emails")
      .update({ body_text: null, snippet: null, to_addresses: [], purged_at: now })
      .eq("tenant_id", tenantId).in("id", ids).is("purged_at", null);
    if (!upErr) emails += ids.length;
  }
  return { emails, files };
}

export async function purgeExpired(admin: SupabaseClient, opts: { now?: Date; limit?: number } = {}): Promise<{ emails: number; files: number; pending?: boolean }> {
  const now = (opts.now ?? new Date()).toISOString();
  const { data: tenants, error } = await readAllPages<{ id: string }>((a, b) => admin.from("tenants").select("id").order("id").range(a, b));
  if (error) throw new Error(error.message);

  const total: { emails: number; files: number; pending?: boolean } = { emails: 0, files: 0 };
  await runPerTenant(tenants ?? [], {
    job: "inbox_purge",
    admin,
    idOf: (t) => t.id,
    budgetMs: BUDGET_MS,
    tenantMs: TENANT_MS,
    run: async (t, { deadline }) => {
      const r = await purgeTenant(admin, t.id, now, opts.limit ?? PURGE_BATCH, softDeadline(deadline, 5_000));
      total.emails += r.emails;
      total.files += r.files;
      if (r.pending) total.pending = true;
    },
  });
  return total;
}
