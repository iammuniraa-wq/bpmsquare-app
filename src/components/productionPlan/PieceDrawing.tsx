"use client";

import { coreGeometry, knownShape, panelCuts, strandXs, type Look3D } from "./three/shapes";

// The flat drawing of a piece to scale: the panel's elevation with its true openings, or the slab's cross-section with its cores and strands. It is what a
// thumbnail shows until the 3D picture is ready, what stands in when WebGL is missing, and the Drawing tab of the piece panel (with the sizes written on it).

const num = (mm: number) => Math.round(mm).toLocaleString("en");
const GLASS = "color-mix(in srgb, var(--pp-plan) 16%, var(--pp-card))";

export type DrawingSize = { width: number } | { pxPerM: number };

export function UnknownPlate({ width = 56, label }: { width?: number; label?: string }) {
  const h = Math.round(width * 0.72);
  return (
    <svg width={width} height={h} viewBox={`0 0 ${width} ${h}`} role="img" aria-label={label ?? "Size not known"}>
      <rect x="1" y="1" width={width - 2} height={h - 2} rx="5" fill="var(--pp-soft)" stroke="var(--pp-ink2)" strokeWidth="1.2" strokeDasharray="4 3" />
    </svg>
  );
}

function pxFor(extentM: number, size: DrawingSize): number {
  return "pxPerM" in size ? size.pxPerM : size.width / extentM;
}

export default function PieceDrawing({ look, size, dim, label }: { look: Look3D; size: DrawingSize; dim?: boolean; label?: string }) {
  const k = knownShape(look);
  if (!k) return <UnknownPlate width={"width" in size ? size.width : 56} label={label} />;
  return k.kind === "panel" ? <PanelDrawing look={look} w={k.w} h={k.h} size={size} dim={dim} label={label} /> : <SlabDrawing look={look} length={k.length} t={k.t} size={size} dim={dim} label={label} />;
}

function PanelDrawing({ look, w, h, size, dim, label }: { look: Look3D; w: number; h: number; size: DrawingSize; dim?: boolean; label?: string }) {
  const pad = dim ? 0.55 : 0.05, W = w + pad * 2, H = h + pad * 2, k = pxFor(W, size);
  const cuts = panelCuts(w * 1000, h * 1000, look.openings);
  let d = `M${pad} ${pad + h}`;
  for (const o of cuts.doors) {
    const x0 = pad + o.x / 1000, x1 = pad + (o.x + o.w) / 1000, top = pad + h - o.h / 1000;
    d += `H${x0}V${top}H${x1}V${pad + h}`;
  }
  d += `H${pad + w}V${pad}H${pad}Z`;
  return (
    <svg width={W * k} height={H * k} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label ?? `Panel ${num(w * 1000)} by ${num(h * 1000)} mm`}>
      <path d={d} fill="var(--pp-none)" stroke="var(--pp-ink2)" strokeWidth=".05" strokeLinejoin="round" />
      {cuts.windows.map((o, i) => {
        const x = pad + o.x / 1000, y = pad + h - (o.y + o.h) / 1000, ow = o.w / 1000, oh = o.h / 1000;
        return (
          <g key={i}>
            <rect x={x} y={y} width={ow} height={oh} fill={GLASS} stroke="var(--pp-ink2)" strokeWidth=".04" />
            <path d={`M${x + ow / 2} ${y}v${oh}`} stroke="var(--pp-ink2)" strokeWidth=".03" />
          </g>
        );
      })}
      {dim && (
        <g fontSize=".38" fill="var(--pp-ink)" fontFamily="inherit" textAnchor="middle">
          <text x={W / 2} y={H - 0.12}>{num(w * 1000)}</text>
          <text transform={`translate(.42 ${H / 2}) rotate(-90)`}>{num(h * 1000)}</text>
        </g>
      )}
    </svg>
  );
}

function SlabDrawing({ look, length, t, size, dim, label }: { look: Look3D; length: number; t: number; size: DrawingSize; dim?: boolean; label?: string }) {
  const c = coreGeometry(t * 1000), pad = dim ? 0.3 : 0.05, W = 1.3 + pad * 2, H = t + pad * 2 + (dim ? 0.15 : 0), k = pxFor(W, size);
  const ox = pad + 0.65, y = (v: number) => pad + t - v;
  const outline = `M${ox - 0.6} ${y(0)}H${ox + 0.6}V${y(t * 0.3)}L${ox + 0.575} ${y(t * 0.45)}V${y(t * 0.7)}L${ox + 0.592} ${y(t)}H${ox - 0.592}L${ox - 0.575} ${y(t * 0.7)}V${y(t * 0.45)}L${ox - 0.6} ${y(t * 0.3)}Z`;
  return (
    <svg width={W * k} height={H * k} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label ?? `Hollow-core slab ${num(length * 1000)} mm long, ${num(t * 1000)} mm thick`}>
      <path d={outline} fill="var(--pp-none)" stroke="var(--pp-ink2)" strokeWidth=".01" strokeLinejoin="round" />
      {Array.from({ length: c.n }, (_, i) => <ellipse key={i} cx={ox + c.x0 + c.pitch * i} cy={y(c.cy)} rx={c.rx} ry={c.ry} fill="var(--pp-card)" stroke="var(--pp-ink2)" strokeWidth=".008" />)}
      {strandXs(look.strands).map((x, i) => <circle key={i} cx={ox + x} cy={y(0.021)} r={0.011} fill="var(--pp-bad)" />)}
      {dim && (
        <g fontSize=".1" fill="var(--pp-ink)" fontFamily="inherit" textAnchor="middle">
          <text x={W / 2} y={H - 0.03}>{num(SLAB_W)}</text>
          <text transform={`translate(.1 ${pad + t / 2}) rotate(-90)`}>{num(t * 1000)}</text>
        </g>
      )}
    </svg>
  );
}

const SLAB_W = 1200;
