"use client";

import { useEffect, useRef, useState } from "react";
import PieceDrawing from "./PieceDrawing";
import type { PieceLook } from "./planStore";
import { useEngine } from "./three/useEngine";
import { knownShape, thumbSize } from "./three/shapes";
import { enqueue, watch } from "./three/thumbQueue";
import type { PieceImage, Scale } from "./three/engine";

/**
 * A small picture of a piece to scale (`pxPerM`) or to a given width. The flat drawing shows at once; the 3D picture replaces it when the engine is ready,
 * the thumbnail is on screen, and its turn in the drawing queue has come. A piece with no known size is a dashed plate with no numbers.
 */
export default function PieceThumb({ look, pxPerM, width, dim }: { look: PieceLook; pxPerM?: number; width?: number; dim?: boolean }) {
  const { engine, version } = useEngine();
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [drawn, setDrawn] = useState<{ id: string; img: PieceImage } | null>(null);
  const known = knownShape(look);
  const scale: Scale = width ? { width } : { pxPerM: pxPerM ?? 13 };
  const box = known ? thumbSize(known, scale) : null;
  const id = `${look.key}|${"width" in scale ? `w${scale.width}` : `p${scale.pxPerM}`}|${version}`;

  useEffect(() => {
    const el = ref.current;
    return el ? watch(el, setVisible) : undefined;
  }, []);

  const cached = engine && visible && known && !dim ? engine.peekImage(look, scale) : null;
  const wantsDraw = !!engine && visible && !!known && !dim && !cached && drawn?.id !== id;

  useEffect(() => {
    if (!wantsDraw || !engine) return;
    return enqueue(() => {
      const img = engine.pieceImage(look, "width" in scale ? { width: scale.width } : { pxPerM: scale.pxPerM });
      if (img) setDrawn({ id, img });
    });
    // `look` and `scale` are covered by `id`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsDraw, engine, id]);

  const img = cached ?? (drawn?.id === id ? drawn.img : null);
  const w = box?.w ?? width ?? 56;
  return (
    <span ref={ref} style={{ display: "inline-grid", placeItems: "center", width: w, height: box?.h, lineHeight: 0, flex: "none" }}>
      {img ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={img.src} width={img.w} height={img.h} alt="" draggable={false} style={{ display: "block", userSelect: "none" }} />
      ) : (
        <PieceDrawing look={look} size={box ? { pxPerM: box.ppm } : { width: w }} dim={dim} />
      )}
    </span>
  );
}
