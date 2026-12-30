import { encodeQr, type EccLevel } from "./encode";

export interface QrSvgOptions {
  ecc?: EccLevel;
  /** Quiet zone in modules; the standard asks for 4. */
  margin?: number;
  /** Rendered width/height in px; omitted means the SVG scales to its container. */
  size?: number;
  label?: string;
}

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function qrSvg(text: string, opts: QrSvgOptions = {}): string {
  const qr = encodeQr(text, { ecc: opts.ecc });
  const margin = Math.max(0, Math.floor(opts.margin ?? 4));
  const n = qr.size + margin * 2;
  let d = "";
  for (let y = 0; y < qr.size; y++) {
    const row = qr.modules[y];
    for (let x = 0; x < qr.size; ) {
      if (!row[x]) {
        x++;
        continue;
      }
      let len = 1;
      while (x + len < qr.size && row[x + len]) len++;
      d += `M${x + margin} ${y + margin}h${len}v1h-${len}z`;
      x += len;
    }
  }
  const dims = opts.size ? ` width="${Math.round(opts.size)}" height="${Math.round(opts.size)}"` : "";
  const label = escapeXml(opts.label ?? "QR code");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}"${dims} ` +
    `shape-rendering="crispEdges" role="img" aria-label="${label}">` +
    `<rect width="${n}" height="${n}" fill="white"/>` +
    `<path d="${d}" fill="black"/></svg>`
  );
}
