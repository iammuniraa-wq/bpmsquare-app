import { notFound } from "next/navigation";
import AnswerForm from "@/components/approvals/AnswerForm";
import PageHeader from "@/components/PageHeader";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import StatusPill from "@/components/ui/StatusPill";
import { ROUTES } from "@/lib/constants";
import { formatMoney, resolveCurrency } from "@/lib/currency";
import { namesFor } from "@/lib/drawings/server";
import { approvalCaller, mayReadRequest } from "@/lib/recordApprovals/access";
import { approvalChip, approvalView, type ApprovalTarget } from "@/lib/recordApprovals/rules";
import { loadRequest, loadTarget } from "@/lib/recordApprovals/server";
import { getTenant } from "@/lib/tenant";
import s from "@/components/projectFlow/Flow.module.css";

/** The page an approver lands on from the email or the inbox: what it is, who asks, and Approve or Reject. They need no role on drawings or estimates. */
export default async function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await approvalCaller();
  if (!c.ok) notFound();
  const { admin, tenantId, actor } = c.ctx;
  const row = await loadRequest(admin, tenantId, id);
  if (!row || !(await mayReadRequest(row, actor.id))) notFound();
  const t = await loadTarget(admin, tenantId, row.object_type as ApprovalTarget, row.object_id);
  if (!t) notFound();
  const names = await namesFor(admin, tenantId, [row.requested_by, row.asked_of, row.decided_by, row.recorded_by]);
  const changed = t.key !== row.proposed_value;
  const view = row.status === "cancelled" ? null : approvalView({ row, stale: changed }, (u) => (u ? names.get(u) ?? null : null), actor.id);
  const cur = resolveCurrency((await getTenant())?.config);
  const file = t.type === "drawings" && !changed ? t.revision : null;
  const fileUrl = `/api/approvals/${row.id}/file?what=record`;
  const pdf = /\.pdf$/i.test(file?.file_name ?? ""), picture = /\.(png|jpe?g)$/i.test(file?.file_name ?? "");
  const chip = approvalChip(view && view.status !== "pending" ? { ...view, stale: false } : null);

  return (
    <>
      <PageHeader title="Approval" />
      <div className={s.ask}>
        <Card padding={18}>
          <div className={s.form}>
            <div>
              <h2 className="bpm-t-section" style={{ margin: 0 }}>{t.label}{file ? ` Rev. ${file.rev_label}` : ""}</h2>
              <div>{t.title}</div>
              <div className={s.quiet} style={{ marginTop: 4 }}>Asked by {view?.requestedBy ?? "a colleague"}{t.projectName ? `, for ${t.projectName}` : ""}</div>
            </div>
            {row.reason && <p style={{ margin: 0, overflowWrap: "anywhere" }}>“{row.reason}”</p>}
            {t.price && (
              <dl className={s.figures}>
                <div><dt>Price</dt><dd>{formatMoney(t.price.price, cur, {})}</dd></div>
                {t.price.cost !== null && <div><dt>Cost</dt><dd>{formatMoney(t.price.cost, cur, {})}</dd></div>}
                {t.price.margin !== null && <div><dt>Margin</dt><dd>{t.price.margin.toLocaleString("en", { maximumFractionDigits: 1 })}%</dd></div>}
              </dl>
            )}
            {file?.file_path && pdf && <iframe src={fileUrl} title={`${t.label} Rev. ${file.rev_label}`} className={s.preview} />}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {file?.file_path && picture && <img src={fileUrl} alt={`${t.label} Rev. ${file.rev_label}`} className={s.previewImg} />}
            {file?.file_path && <div><Button size="sm" href={fileUrl} target="_blank" rel="noopener noreferrer" style={{ minHeight: 44 }}>Open the drawing</Button></div>}
          </div>
        </Card>
        <Card padding={18}>
          {view?.status === "pending" && changed ? <EmptyState title="This changed since you were asked" text={t.type === "drawings" ? "A newer revision was made. The sender has to ask again." : "The price is different now. The sender has to ask again."} />
            : view?.mine ? <AnswerForm requestId={row.id} />
            : view?.status === "pending" ? <EmptyState title={`Waiting for ${view.who}`} />
            : <EmptyState title="Nothing is waiting" text={view?.comment ? `“${view.comment}”` : view ? undefined : "The request was withdrawn."} action={chip ? <StatusPill label={chip.label} tone={chip.tone} /> : <Button href={ROUTES.dashboard}>Go to the home page</Button>} />}
        </Card>
      </div>
    </>
  );
}
