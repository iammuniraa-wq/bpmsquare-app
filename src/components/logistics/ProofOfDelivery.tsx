"use client";

import { useRef, useState } from "react";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ErrorLine } from "./kit";

/** Draw with a finger or a mouse. */
function SignaturePad({ canvas, onDraw }: { canvas: React.RefObject<HTMLCanvasElement | null>; onDraw: () => void }) {
  const drawing = useRef(false);
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - box.left) * e.currentTarget.width) / box.width, ((e.clientY - box.top) * e.currentTarget.height) / box.height] as const;
  };
  return (
    <canvas ref={canvas} width={600} height={220} aria-label="Signature" data-guide="logistics.pod.signature"
      style={{ width: "100%", maxWidth: 600, border: "1px solid var(--line)", borderRadius: 10, background: "white", touchAction: "none" }}
      onPointerDown={(e) => {
        const g = e.currentTarget.getContext("2d");
        if (!g) return;
        drawing.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        g.lineWidth = 3;
        g.lineCap = "round";
        g.strokeStyle = "black";
        g.beginPath();
        g.moveTo(...point(e));
      }}
      onPointerMove={(e) => {
        const g = drawing.current ? e.currentTarget.getContext("2d") : null;
        if (!g) return;
        g.lineTo(...point(e));
        g.stroke();
        onDraw();
      }}
      onPointerUp={() => { drawing.current = false; }}
    />
  );
}

export default function ProofOfDelivery({ deliveryId, onSaved }: { deliveryId: string; onSaved: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [signed, setSigned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    const form = new FormData();
    form.set("name", name);
    form.set("note", note);
    for (const p of photos) form.append("photo", p);
    if (signed && canvas.current) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.current!.toBlob(resolve, "image/png"));
      if (blob) form.set("signature", new File([blob], "signature.png", { type: "image/png" }));
    }
    const r = await fetch(`/api/logistics/deliveries/${deliveryId}/pod`, { method: "POST", body: form });
    setBusy(false);
    if (!r.ok) return setError((await r.json().catch(() => ({}))).error ?? "Could not save");
    onSaved();
  }

  return (
    <Card title="Proof of delivery" style={{ marginTop: 12 }}>
      <div className="bpm-tap">
        <Field label="Received by"><Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></Field>
        <SignaturePad canvas={canvas} onDraw={() => setSigned(true)} />
        {signed && <div><Button size="sm" variant="quiet" onClick={() => { canvas.current?.getContext("2d")?.clearRect(0, 0, 600, 220); setSigned(false); }}>Clear signature</Button></div>}
        <Field label="Photos"><input type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={(e) => setPhotos([...(e.target.files ?? [])].slice(0, 4))} /></Field>
        <Field label="Note"><Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorLine text={error} />
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={save} data-guide="logistics.pod.save">Mark delivered</Button>
        </div>
      </div>
    </Card>
  );
}
