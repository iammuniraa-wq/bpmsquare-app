"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import s from "./middleware.module.css";
import { checkItemPush, listProjectChoices, sendItemPush, type ItemPushAnswer, type ItemPushCheck, type ItemPushSend } from "./api";
import { MIDDLEWARE_TIPS } from "./tips";
import { Notice, ProblemNotice, useLoad } from "./ui";

// One project's items and bills of materials, to Finance and Operations. Check reads the ERP and writes nothing; Send creates what
// is missing, once (it looks before each write, and a second press sends nothing twice). The lines it writes are in the Monitor.

const PART: Record<string, string> = { new: "New", exists: "In F&O", sent: "Sent", changed: "Changed here", partial: "Unfinished", none: "" };
const SHOWN = 5;

export function ItemPushCard({ connected }: { connected: boolean }) {
  const projects = useLoad(listProjectChoices, []);
  const [projectId, setProjectId] = useState("");
  const [busy, setBusy] = useState<"check" | "send" | null>(null);
  const [check, setCheck] = useState<ItemPushAnswer<ItemPushCheck> | null>(null);
  const [sent, setSent] = useState<ItemPushAnswer<ItemPushSend> | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [all, setAll] = useState(false);

  const run = async (mode: "check" | "send") => {
    setBusy(mode); setProblem(null); setAll(false);
    if (mode === "check") setSent(null); else setCheck(null);
    try {
      if (mode === "check") setCheck(await checkItemPush(projectId));
      else setSent(await sendItemPush(projectId));
    } catch (e) {
      setProblem(e);
    } finally {
      setBusy(null);
    }
  };

  const rows = check && check.ok ? check.result.rows : [];
  const nothingToSend = !!check && check.ok && rows.length === 0;
  const showRoute = rows.some((r) => r.route !== "none");
  const failed = sent && sent.ok ? sent.result.steps.filter((x) => x.status === "failed" || x.status === "changed") : [];

  return (
    <Card title="Send items and BOM to the ERP" info={MIDDLEWARE_TIPS.itemPush}>
      <div className={s.stack} style={{ gap: 12 }} aria-label="Send items and BOM">
        {projects.error != null ? <ProblemNotice error={projects.error} onRetry={() => void projects.reload()} /> : (
          <Field label="Project" htmlFor="ip-project" style={{ marginBottom: 0 }}>
            <select id="ip-project" className="bpm-input" value={projectId} disabled={projects.loading} onChange={(e) => { setProjectId(e.target.value); setCheck(null); setSent(null); }}>
              <option value="">{projects.loading ? "Loading…" : projects.data && projects.data.length ? "Choose a project…" : "No project yet"}</option>
              {(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </Field>
        )}
        <div className={`${s.row} bpm-tap`}>
          <Button onClick={() => void run("check")} loading={busy === "check"} disabled={!projectId || !!busy || !connected}>Check</Button>
          <Button variant={check && check.ok && rows.length > 0 ? "primary" : undefined} onClick={() => void run("send")} loading={busy === "send"} disabled={!projectId || !!busy || !connected || nothingToSend}>Send</Button>
        </div>
        {problem != null && <ProblemNotice error={problem} />}

        {check && !check.ok && <Notice tone="err"><span className={s.noticeStrong}>{check.headline}</span>{check.fix ? <> {check.fix}</> : null}</Notice>}
        {check && check.ok && (
          <>
            <Notice tone={check.result.ok ? "ok" : "warn"}>{check.result.headline}</Notice>
            {nothingToSend && <Notice tone="info">This project has no items yet. Release a drawing with an element schedule, then create the items on the project's Items and BOM tab.</Notice>}
            <ul className={s.stack} style={{ gap: 6, listStyle: "none", margin: 0, padding: 0 }} aria-label="Items checked">
              {(all ? rows : rows.slice(0, SHOWN)).map((r) => (
                <li key={r.product_id} className={s.stack} style={{ gap: 2 }}>
                  <span className={s.noticeStrong}>{r.item_number}</span>
                  <span>
                    Item: {PART[r.item] || "-"}
                    {r.bom !== "none" ? `, BOM: ${PART[r.bom]}` : ""}
                    {showRoute && r.route !== "none" ? `, Route: ${PART[r.route]}` : ""}
                  </span>
                  {[...r.blockers, ...r.warnings].map((m) => <span key={m}>{m}</span>)}
                </li>
              ))}
            </ul>
            {rows.length > SHOWN && <div className={s.row}><Button size="sm" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${rows.length}`}</Button></div>}
            {check.result.after.map((a) => <Notice key={a} tone="info">{a}</Notice>)}
          </>
        )}

        {sent && !sent.ok && <Notice tone="err"><span className={s.noticeStrong}>{sent.headline}</span>{sent.fix ? <> {sent.fix}</> : null}</Notice>}
        {sent && sent.ok && (
          <>
            <Notice tone={sent.result.ok ? "ok" : "err"}>{sent.result.headline}</Notice>
            {failed.map((x) => <Notice key={`${x.sku}${x.step}${x.key}`} tone={x.status === "failed" ? "err" : "warn"}>{x.sku} {x.step.replace("_", " ")}: {x.message}</Notice>)}
            {sent.result.after.map((a) => <Notice key={a} tone="info">{a}</Notice>)}
          </>
        )}
      </div>
    </Card>
  );
}
