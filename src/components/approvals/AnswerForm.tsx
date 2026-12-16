"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Textarea } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import s from "@/components/projectFlow/Flow.module.css";

/** Approve or Reject, for the person who was asked. A rejection says what has to change. */
export default function AnswerForm({ requestId }: { requestId: string }) {
  const router = useRouter();
  const { toast } = useFeel();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<"" | "approved" | "rejected">("");
  const [error, setError] = useState("");
  async function answer(decision: "approved" | "rejected") {
    if (decision === "rejected" && !comment.trim()) { setError("Say what has to change"); return; }
    setBusy(decision); setError("");
    const r = await fetch(`/api/approvals/${requestId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, comment }) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { error?: string; told?: boolean } | null;
    setBusy("");
    if (!r?.ok) { setError(j?.error ?? "Your answer could not be saved. Try again."); return; }
    toast({ text: `${decision === "approved" ? "Approved" : "Rejected"}.${j?.told ? " The sender is told." : ""}`, tone: "success" });
    router.refresh();
  }
  return (
    <div className={s.form}>
      <Field label="Comment" info="Needed only when you reject." error={error || undefined} style={{ marginBottom: 0 }}>
        <Textarea value={comment} onChange={(e) => { setComment(e.target.value); setError(""); }} rows={3} maxLength={1000} />
      </Field>
      <div className={s.decide} data-guide="approval.decide">
        <Button variant="primary" loading={busy === "approved"} disabled={busy !== ""} onClick={() => void answer("approved")}>Approve</Button>
        <Button variant="secondary" loading={busy === "rejected"} disabled={busy !== ""} onClick={() => void answer("rejected")}>Reject</Button>
      </div>
    </div>
  );
}
