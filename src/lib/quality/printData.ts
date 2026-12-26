import "server-only";
import { signedLink } from "./filesServer";
import { loadCheck } from "./checksServer";
import { loadNcr } from "./ncrServer";
import { DISPOSITION_LABEL, NCR_LABEL, STAGE_LABEL } from "./words";
import { signerNames, type QualityCtx } from "./server";
import type { PrintBlock } from "@/components/quality/QualityPrint";

const date = (iso: string | null | undefined) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : null;
/** The inspection time as it was typed: it is a local time on the customer's site, so no time zone is applied. */
export const inspectionText = (at: string | null | undefined) => (at ? [date(at), at.slice(11, 16)].filter(Boolean).join(" ") : null);

export async function rfiPrint(req: QualityCtx, checkId: string): Promise<{ refNo: string; blocks: PrintBlock[]; codes: string } | null> {
  const found = await loadCheck(req, checkId);
  if (!found || found.check.rfi_status === "none" || !found.check.rfi) return null;
  const { check, subjects } = found;
  const rfi = check.rfi!;
  const answer = rfi.answer;
  return {
    refNo: rfi.no, codes: "",
    blocks: [
      { kind: "facts", rows: [
        ["Project", check.project_label], ["To", rfi.to_name ?? rfi.to.join(", ")], ["Discipline", rfi.discipline], ["Inspection", inspectionText(rfi.inspection_at)],
        ["Location", rfi.location], ["Stage", STAGE_LABEL[check.stage]], ["Check", check.ref], ["Reference documents", rfi.reference_docs], ["Sent on", date(rfi.sent_at)],
      ] },
      { kind: "text", title: "To be inspected", text: rfi.work },
      { kind: "table", title: "Pieces", head: ["#", "Piece"], rows: subjects.map((s, i) => [String(i + 1), s.label]) },
      { kind: "table", title: "Customer answer", head: ["Code", "Comment", "Name", "Position", "Date", "Signature"], rows: [answer ? [answer.code, answer.comment, answer.name, answer.position, date(answer.date), ""] : ["", "", "", "", "", ""]] },
    ],
  };
}

/** The NCR as it is printed. The cost is never printed: the sheet is made to be passed on. */
export async function ncrPrint(req: QualityCtx, ncrId: string): Promise<{ refNo: string; blocks: PrintBlock[] } | null> {
  const found = await loadNcr(req, ncrId);
  if (!found) return null;
  const { ncr, subjects, files } = found;
  const urls = (await Promise.all(files.filter((f) => f.mime_type?.startsWith("image/")).slice(0, 12).map((f) => signedLink(req.admin, req.tenantId, f.id)))).filter((u): u is string => !!u);
  const signers = await signerNames(req, ncr.approvals ?? [], (a) => a.decided_by, (a) => a.decided_name);
  return {
    refNo: ncr.ref ?? "NCR",
    blocks: [
      { kind: "facts", rows: [
        ["Title", ncr.title], ["Status", NCR_LABEL[ncr.status]], ["Project", ncr.project_label], ["Raised on", date(ncr.created_at)],
        ["Raised against", ncr.against_dept], ["Cause", ncr.cause], ["Pieces", subjects.map((s) => s.label).join(", ")],
        ["Disposition", ncr.disposition ? DISPOSITION_LABEL[ncr.disposition] : null],
      ] },
      { kind: "text", title: "Description", text: ncr.description },
      { kind: "text", title: "Justification", text: ncr.disposition_note },
      { kind: "table", title: "Actions", head: ["Action", "Detail", "Responsible", "Target", "Actual"], rows: [
        ["Correction", ncr.correction, ncr.correction_owner, date(ncr.correction_target), date(ncr.correction_done)],
        ["Corrective action", ncr.corrective_action, ncr.corrective_owner, date(ncr.corrective_target), date(ncr.corrective_done)],
      ] },
      { kind: "text", title: "Root cause", text: ncr.root_cause },
      { kind: "table", title: "Approvals", head: ["Step", "Name", "Date", "Comment"], rows: (ncr.approvals ?? []).map((a, i) => [a.label, signers[i], date(a.decided_at), a.comment]) },
      { kind: "photos", title: "Photos", urls },
    ],
  };
}
