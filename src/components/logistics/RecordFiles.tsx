"use client";

import { useState } from "react";
import Card from "@/components/ui/Card";
import { ErrorLine, day, useLoad } from "./kit";

type FileRow = { id: string; kind: string; file_name: string | null; created_at: string };
const KIND: Record<string, string> = { pod_photo: "Delivery photo", pod_signature: "Signature", damage_photo: "Damage photo", attachment: "File" };

/** Photos, signatures and attachments of one record. `version` reloads the list after another part of the screen added one. */
export default function RecordFiles({ objectType, objectId, version }: { objectType: "delivery" | "goods_receipt" | "stock_count"; objectId: string; version?: string }) {
  const list = useLoad<{ rows: FileRow[]; needsDatabaseUpdate?: boolean }>(`/api/logistics/files?object_type=${objectType}&object_id=${objectId}${version ? `&v=${encodeURIComponent(version)}` : ""}`);
  const [error, setError] = useState("");
  if (list.data?.needsDatabaseUpdate || !list.data) return null;

  async function add(file: File) {
    setError("");
    const form = new FormData();
    form.set("object_type", objectType);
    form.set("object_id", objectId);
    form.set("kind", "attachment");
    form.set("file", file);
    const r = await fetch("/api/logistics/files", { method: "POST", body: form });
    if (!r.ok) return setError((await r.json().catch(() => ({}))).error ?? "Could not add the file");
    list.reload();
  }

  return (
    <Card title="Files" style={{ marginTop: 12 }}>
      {list.data.rows.map((f) => (
        <div key={f.id} style={{ fontSize: 13, padding: "4px 0" }}>
          <a href={`/api/logistics/files/${f.id}`} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>{f.file_name ?? "File"}</a> · {KIND[f.kind] ?? f.kind} · {day(f.created_at)}
        </div>
      ))}
      <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" aria-label="Add a file" data-guide="logistics.files.add" onChange={(e) => { const f = e.target.files?.[0]; if (f) add(f); e.target.value = ""; }} />
      <ErrorLine text={error} />
    </Card>
  );
}
