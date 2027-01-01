"use client";

import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

// A text box first: a paired scanner types the code and sends Enter. The camera button only appears where the browser can
// read bar codes itself (Chrome and Edge on Android); iPhone Safari has no reader, so typing or a scanner is used there.

type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;

const FORMATS = ["code_128", "ean_13", "ean_8", "upc_a", "qr_code"];

export function signal(ok: boolean) {
  navigator.vibrate?.(ok ? 60 : [80, 60, 80]);
  try {
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    tone.frequency.value = ok ? 880 : 220;
    tone.connect(audio.destination);
    tone.onended = () => void audio.close();
    tone.start();
    tone.stop(audio.currentTime + (ok ? 0.08 : 0.25));
  } catch { /* no sound on this device */ }
}

export default function ScanField({ label, onCode }: { label: string; onCode: (code: string) => void }) {
  const [text, setText] = useState("");
  const [canScan, setCanScan] = useState(false);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLDivElement>(null);
  const submit = useRef(onCode);
  submit.current = onCode;

  useEffect(() => { setCanScan("BarcodeDetector" in window && !!navigator.mediaDevices?.getUserMedia); }, []);

  useEffect(() => {
    if (!camera) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let live = true;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!live || !video.current) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.current.srcObject = stream;
        await video.current.play();
        const Ctor = (window as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector;
        const detector = new Ctor({ formats: FORMATS });
        timer = setInterval(async () => {
          const found = video.current ? await detector.detect(video.current).catch(() => []) : [];
          if (found[0]?.rawValue && live) {
            live = false;
            setCamera(false);
            submit.current(found[0].rawValue);
          }
        }, 250);
      } catch {
        setError("The camera could not be opened");
        setCamera(false);
      }
    })();
    return () => {
      live = false;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camera]);

  return (
    <div ref={input} data-guide="logistics.m.scan">
      <form onSubmit={(e) => { e.preventDefault(); const code = text.trim(); setText(""); setError(""); if (code) onCode(code); }} style={{ display: "flex", gap: 8 }}>
        <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={label} aria-label={label} enterKeyHint="go" autoCapitalize="characters" autoCorrect="off" style={{ fontSize: 16, minHeight: 48, flex: 1 }} />
        {canScan && <Button type="button" onClick={() => setCamera((c) => !c)}>{camera ? "Close" : "Camera"}</Button>}
      </form>
      {camera && <video ref={video} muted playsInline style={{ width: "100%", maxHeight: 260, objectFit: "cover", borderRadius: 10, marginTop: 8 }} />}
      {error && <div role="alert" style={{ color: "var(--err-ink)", fontSize: 13 }}>{error}</div>}
    </div>
  );
}
