import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { aiConfigured, EstimatorAiError, meteredAsk, notConfiguredResponse } from "@/lib/estimator/aiServer";
import { likelyAccount } from "@/lib/inbox/convert";

// POST { text } -- read a pasted customer email and PROPOSE a lead: a short title, who wrote, the company, a summary, and this
// workspace's account whose name matches the company. Nothing is saved; the New lead dialog fills its fields for the person to
// check. Used while the workspace has no mailbox connected (the shared inbox does the same from a real message). Counts against
// the workspace's AI allowance (surface "lead_intake"). 503 { configured: false } when no AI key is set.

export const maxDuration = 60;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "company", "contact_name", "contact_email", "summary"],
  properties: {
    title: { type: "string", description: "A short lead title: what is asked for and for which project, at most 90 characters." },
    company: { type: "string", description: "The customer's company name as written in the email, or empty." },
    contact_name: { type: "string", description: "The sender's name, or empty." },
    contact_email: { type: "string", description: "The sender's email address, or empty." },
    summary: { type: "string", description: "Two or three sentences: what they need, quantities, due date. Facts from the email only." },
  },
} as const;

type Read = { title: string; company: string; contact_name: string; contact_email: string; summary: string };

export async function POST(req: NextRequest) {
  let tenantId: string, userId: string | null, supabase;
  try {
    ({ supabase, tenantId, userId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (!(await tenantHasFeature(supabase, tenantId, "leads"))) return NextResponse.json({ error: "Leads are not enabled for your workspace" }, { status: 403 });
  if (!aiConfigured()) return notConfiguredResponse();
  const body = (await req.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim().slice(0, 20000) : "";
  if (text.length < 20) return NextResponse.json({ error: "Paste the email first." }, { status: 422 });

  try {
    const ask = meteredAsk({ tenantId, userId }, "lead_intake", 1500);
    const out = (await ask(`Read this customer email and propose a sales lead.\n<email>\n${text}\n</email>`, SCHEMA)) as Read;
    const account = out.company ? await likelyAccount(createAdminSupabase(), tenantId, out.company) : null;
    return NextResponse.json({ configured: true, ...out, account });
  } catch (e) {
    if (e instanceof EstimatorAiError) return NextResponse.json({ error: e.message, configured: e.status !== 503 }, { status: e.status });
    console.error("[leads] AI read failed", e);
    return NextResponse.json({ error: "The email could not be read. Fill the lead by hand." }, { status: 500 });
  }
}
