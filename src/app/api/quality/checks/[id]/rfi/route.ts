import { NextResponse, type NextRequest } from "next/server";
import { Resend } from "resend";
import { logEmail } from "@/lib/emailLog";
import { emailOutputFor, resolveOutbound } from "@/lib/emailOutput";
import { printUrlToPdf } from "@/lib/pdf/printUrlToPdf";
import { checkLabel, loadCheck } from "@/lib/quality/checksServer";
import { checkUploads, readQualityBody, storeFiles } from "@/lib/quality/filesServer";
import { inspectionText } from "@/lib/quality/printData";
import { actorOf, answer, failureResponse, loadQualitySettings, log, notFoundResponse, openQualityRequest, refuse, writeFailed } from "@/lib/quality/server";
import { parseRfi, parseRfiAnswer } from "@/lib/quality/writes";
import type { Rfi } from "@/lib/quality/types";
import { getTenant } from "@/lib/tenant";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST  /api/quality/checks/[id]/rfi   { to, to_name?, no?, discipline?, work, reference_docs?, location?, inspection_at? }   sends the customer
//       inspection request by e-mail with its PDF. The output channel decides where it really goes (a demo workspace never reaches a customer).
//       Sending again replaces the recipients and the date and clears the answer.
// PATCH /api/quality/checks/[id]/rfi   { code, comment?, name?, position?, date? } + optional file `proof`   records the customer's answer.

type Ctx = { params: Promise<{ id: string }> };
const sendable = (status: string) => status === "in_review" || status === "done";

export async function POST(request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const parsed = parseRfi(await request.json().catch(() => null));
  if (!parsed.ok) return refuse(parsed.error);
  const input = parsed.value;
  try {
    const found = await loadCheck(req, (await params).id);
    if (!found) return notFoundResponse();
    const { check } = found;
    if (!sendable(check.status)) return refuse("Submit the check before the customer is asked to inspect", 409);
    const tenant = await getTenant();
    if (!tenant) return notFoundResponse();
    if (!process.env.RESEND_API_KEY) return refuse("Email sending isn't configured yet.", 500);
    const no = input.no ?? check.rfi?.no ?? `RFI-${(check.ref ?? "").replace(/\D/g, "") || "1"}`;
    const { settings } = await loadQualitySettings(req.admin, req.tenantId);
    const companyName = tenant.name || "our team";
    const text = [
      input.to_name ? `Dear ${input.to_name},` : "Dear Sir/Madam,", "",
      "Please inspect the following.", "",
      `Request no.: ${no}`,
      check.project_label && `Project: ${check.project_label}`,
      input.discipline && `Discipline: ${input.discipline}`,
      `To be inspected: ${input.work}`,
      input.inspection_at && `Date and time: ${inspectionText(input.inspection_at)}`,
      input.location && `Location: ${input.location}`,
      input.reference_docs && `Reference documents: ${input.reference_docs}`, "",
      `Please reply with your code: ${settings.rfiCodes.map((c) => `${c.code} ${c.label}`).join(", ")}`, "",
      "Regards,", companyName,
    ].filter((l): l is string => typeof l === "string").join("\n");
    const routed = resolveOutbound(emailOutputFor(tenant), { to: input.to, subject: `Request for inspection ${no}: ${check.project_label ?? check.template_name}`, text });
    if (!routed.ok) return refuse(routed.error, 400);
    const mail = routed.email;
    const rfi: Rfi = { ...input, no, sent_at: new Date().toISOString(), sent_by: req.userId, redirected: mail.redirected };

    // Saved before rendering: the PDF is printed from the record. Put back when the send fails.
    const save = (patch: Record<string, unknown>) => req.admin.from("quality_checks").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", check.id).eq("tenant_id", req.tenantId);
    const before = { rfi: check.rfi, rfi_status: check.rfi_status };
    const saved = await save({ rfi, rfi_status: "requested" });
    if (saved.error) return writeFailed(saved.error, "inspection request");
    const pdf = await printUrlToPdf(new URL(`/quality/checks/${check.id}/print`, new URL(request.url).origin).toString(), { cookie: request.headers.get("cookie") ?? "" });
    if (!pdf.ok) {
      await save(before);
      return refuse("The request PDF could not be made. Nothing was sent.", pdf.status);
    }
    const sendingDomain = process.env.RESEND_SENDING_DOMAIN || "bpmsquare.com";
    const local = (tenant.slug || "quality").toLowerCase().replace(/[^a-z0-9._-]/g, "");
    const result = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: `${companyName} <${local}@${sendingDomain}>`,
      to: mail.to, replyTo: tenant.company_info?.email || undefined, subject: mail.subject, text: mail.text,
      attachments: [{ filename: `${no.replace(/[^A-Za-z0-9._-]+/g, "-")}.pdf`, content: pdf.pdf }],
    });
    const who = await actorOf(req);
    await logEmail(req.supabase, {
      tenantId: req.tenantId, kind: "quality", toEmail: mail.to.join(", "), subject: mail.subject, status: result.error ? "failed" : "sent", error: result.error?.message,
      relatedObjectType: "quality_checks", relatedObjectId: check.id, relatedObjectLabel: checkLabel(check), actorId: who.actorId, actorEmail: who.actorEmail,
    });
    if (result.error) {
      await save(before);
      console.error("[quality/rfi] send failed", result.error);
      return refuse("Failed to send email", 502);
    }
    await log(req, "quality_checks", check.id, checkLabel(check), "update", [
      { field: `Inspection request ${no}`, from: null, to: mail.redirected ? `${mail.to.join(", ")} (redirected; addressed to ${input.to.join(", ")})` : input.to.join(", ") },
    ]);
    return NextResponse.json({ ok: true, sentTo: mail.to.join(", "), redirected: mail.redirected, no, rfi });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  try {
    const found = await loadCheck(req, (await params).id);
    if (!found) return notFoundResponse();
    const { check } = found;
    if (!check.rfi || !sendable(check.status)) return refuse("No inspection request is waiting on this check", 409);
    const sent = await readQualityBody(request);
    const parsed = parseRfiAnswer(sent.body);
    if (!parsed.ok) return refuse(parsed.error);
    const { settings } = await loadQualitySettings(req.admin, req.tenantId);
    const code = settings.rfiCodes.find((c) => c.code === parsed.value.code);
    if (!code) return refuse("That answer code is not one of yours");
    let fileId: string | null = null;
    if (sent.proof) {
      const checked = await checkUploads([sent.proof]);
      if (!checked.ok) return refuse(checked.error);
      const stored = await storeFiles(req.admin, { tenantId: req.tenantId, userId: req.userId, ownerType: "check", ownerId: check.id, kind: "document" }, checked.items);
      if (!stored.ok) return refuse(stored.error, 500);
      fileId = stored.ids[0];
    }
    const status = code.accepts ? "accepted" : "refused";
    const rfi: Rfi = { ...check.rfi, answer: { ...parsed.value, label: code.label, accepts: code.accepts, file_id: fileId, recorded_by: req.userId } };
    const { error } = await req.admin.from("quality_checks").update({ rfi, rfi_status: status, updated_at: new Date().toISOString() }).eq("id", check.id).eq("tenant_id", req.tenantId);
    if (error) return writeFailed(error, "answer");
    await log(req, "quality_checks", check.id, checkLabel(check), "update", [{ field: "Customer answer", from: null, to: `${code.code} ${code.label}` }]);
    return NextResponse.json({ ok: true, status });
  } catch (e) {
    return failureResponse(e);
  }
}
