import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDb } from "./testing/memoryDb";
import { CH_OPEN, ENV_KEY, T1, T2, U_ADMIN, world } from "./testing/fixtures";

process.env.FIELD_ENCRYPTION_KEY = ENV_KEY;

const h = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], answer: null as unknown, fail: null as unknown, configured: true }));

vi.mock("@/lib/ai/structured", () => {
  class AiError extends Error { constructor(m: string, public status = 422) { super(m); } }
  return {
    AiError,
    aiConfigured: () => h.configured,
    askStructuredMetered: async (c: Record<string, unknown>) => {
      h.calls.push(c);
      if (h.fail) throw h.fail;
      return h.answer;
    },
  };
});

import { encrypt } from "@/lib/encryption";
import { generateSummary, loadCachedSummary, summaryOffered, SUMMARY_SURFACE } from "./aiSummaryServer";
import type { InboxCtx } from "./server";

let db: MemoryDb;
const ctx = (over: Partial<InboxCtx> = {}) => ({ admin: db, tenantId: T1, userId: U_ADMIN, features: { ai_assistant: true, inbox: true }, ...over }) as unknown as InboxCtx;
const email = () => ({ id: "em-1", direction: "in" as const, purged_at: null, subject: "RFQ fence", from_name: "Ali", from_address: "ali@x.test", body_text: "Need 300 m of fence in Dammam by March." });
const ANSWER = { asked: [{ item: "Fence", quantity: "300", unit: "m" }], project_name: null, location: "Dammam", customer_name: "Ali", company_name: null, dates: [{ label: "Needed by", date: "March" }], attachments: [], missing: ["Drawings"], po: { is_po: false, po_number: null, po_date: null, po_value: null } };

beforeEach(() => {
  db = world();
  db.rows("inbound_emails").push({ id: "em-1", tenant_id: T1, channel_id: CH_OPEN, direction: "in", ai_summary: null, ai_summary_at: null });
  h.calls.length = 0; h.answer = ANSWER; h.fail = null; h.configured = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("AI summary of an enquiry", () => {
  it("is offered only with the AI module on and a key configured", () => {
    expect(summaryOffered(ctx())).toBe(true);
    expect(summaryOffered(ctx({ features: { inbox: true } }))).toBe(false);
    h.configured = false;
    expect(summaryOffered(ctx())).toBe(false);
  });

  it("is made once through the metered call, stored encrypted, and not billed again", async () => {
    const a = await generateSummary(ctx(), email());
    expect(a.ok && a.cached).toBe(false);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].surface).toBe(SUMMARY_SURFACE);
    expect(h.calls[0].tenantId).toBe(T1);
    expect(String(h.calls[0].prompt)).toContain("<email>");
    const stored = db.rows("inbound_emails")[0].ai_summary as string;
    expect(stored).toBeTruthy();
    expect(stored).not.toContain("Dammam");
    const b = await generateSummary(ctx(), email());
    expect(b.ok && b.cached).toBe(true);
    expect(h.calls).toHaveLength(1);
    expect((await loadCachedSummary(ctx(), "em-1")).stored?.summary.location).toBe("Dammam");
  });

  it("does not run when AI is off, the mail is outgoing or cleared", async () => {
    expect((await generateSummary(ctx({ features: { inbox: true } }), email())).ok).toBe(false);
    expect((await generateSummary(ctx(), { ...email(), direction: "out" })).ok).toBe(false);
    expect((await generateSummary(ctx(), { ...email(), body_text: null })).ok).toBe(false);
    expect(h.calls).toHaveLength(0);
  });

  it("a second open while the first is running does not pay twice, and a failure releases the claim", async () => {
    db.rows("inbound_emails")[0].ai_summary_at = new Date().toISOString();
    const busy = await generateSummary(ctx(), email());
    expect(!busy.ok && busy.status).toBe(409);
    expect(h.calls).toHaveLength(0);

    db.rows("inbound_emails")[0].ai_summary_at = null;
    h.fail = new Error("boom");
    const failed = await generateSummary(ctx(), email());
    expect(failed.ok).toBe(false);
    expect(db.rows("inbound_emails")[0].ai_summary_at).toBeNull();
    h.fail = null;
    expect((await generateSummary(ctx(), email())).ok).toBe(true);
  });

  it("an empty answer is not stored", async () => {
    h.answer = { asked: [], po: {} };
    const r = await generateSummary(ctx(), email());
    expect(r.ok).toBe(false);
    expect(db.rows("inbound_emails")[0].ai_summary).toBeNull();
  });

  it("reads another workspace's email as not there", async () => {
    db.rows("inbound_emails").push({ id: "em-2", tenant_id: T2, channel_id: CH_OPEN, ai_summary: encrypt(JSON.stringify(ANSWER)) });
    expect((await loadCachedSummary(ctx(), "em-2")).stored).toBeNull();
  });

  it("degrades while migration 0272 is pending", async () => {
    db.missingColumns.inbound_emails = new Set(["ai_summary", "ai_summary_at"]);
    const c = await loadCachedSummary(ctx(), "em-1");
    expect(c.pending).toBe(true);
    const r = await generateSummary(ctx(), email());
    expect(!r.ok && r.status).toBe(503);
    expect(h.calls).toHaveLength(0);
  });
});
