import { NextResponse, type NextRequest } from "next/server";
import { prepareRead, readGuard, runRead } from "@/lib/tender/read/server";

// Read a tender package with AI (owner decision 2026-12-13). Two steps, because a package is often bigger than one request may carry:
// POST { step: "prepare", files: [{ name, size }] } -> { read_id, targets: [{ path, token }] }  (the browser uploads each file to its target)
// POST { step: "read", read_id, files: [{ path, name }] } -> { files, proposal }                (the uploads are removed before this answers)
// Nothing is saved: the answer is a proposal a person checks before New tender (or the BOQ tab) creates anything.
// Behind gcc_tender + pipeline; the tenant comes from the session and every path must sit in this workspace's own read folder.

export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const gate = await readGuard();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  if (body.step === "prepare") {
    const out = await prepareRead(gate.ctx, body.files);
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json({ read_id: out.read_id, targets: out.targets });
  }
  if (body.step === "read") {
    const out = await runRead(gate.ctx, body);
    if (!out.ok) return NextResponse.json({ error: out.error, configured: out.status !== 503 }, { status: out.status });
    return NextResponse.json({ configured: true, files: out.files, proposal: out.proposal });
  }
  return NextResponse.json({ error: "step must be prepare or read" }, { status: 400 });
}
