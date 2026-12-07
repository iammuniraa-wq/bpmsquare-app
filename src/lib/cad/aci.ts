// AutoCAD Color Index (ACI) to a colour, and the contrast adjustment the viewer applies on its background. Pure.
// The drawing's own layer colours are the one place the viewer shows colours that are not theme tokens.

const BASE: Record<number, string> = {
  1: "#ff0000", 2: "#ffff00", 3: "#00ff00", 4: "#00ffff", 5: "#0000ff", 6: "#ff00ff",
  8: "#808080", 9: "#c0c0c0",
  250: "#333333", 251: "#505050", 252: "#696969", 253: "#828282", 254: "#bebebe", 255: "#ffffff",
};
// AutoCAD's table: value 255, 204, 153, 127, 76 of 255; every second index has half the saturation. Components are truncated, as the table is.
const LEVELS = [1, 0.8, 0.6, 0.5, 0.3];

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n * 255))).toString(16).padStart(2, "0");
const hexT = (n: number) => Math.floor(Math.min(255, Math.max(0, n * 255 + 1e-6))).toString(16).padStart(2, "0");

function hsv(h: number, s: number, v: number): string {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${hexT(r + m)}${hexT(g + m)}${hexT(b + m)}`;
}

/** The colour of an ACI index (1 to 255). 7 is "white or black, whichever shows" and 0 or 256 are "by block" and "by layer": all of those return null (the viewer uses its text colour). */
export function aciToHex(aci: number | null | undefined): string | null {
  if (aci === null || aci === undefined || !Number.isInteger(aci)) return null;
  if (aci <= 0 || aci === 7 || aci >= 256) return null;
  if (BASE[aci]) return BASE[aci];
  if (aci >= 10 && aci <= 249) {
    const i = aci - 10;
    const hue = Math.floor(i / 10) * 15;
    const within = i % 10;
    return hsv(hue, within % 2 === 0 ? 1 : 0.5, LEVELS[Math.floor(within / 2)]);
  }
  return null;
}

/** A true-colour value (group 420, a 24-bit integer) as a hex colour. */
export function rgbIntToHex(n: number | null | undefined): string | null {
  if (n === null || n === undefined || !Number.isInteger(n) || n < 0 || n > 0xffffff) return null;
  return `#${n.toString(16).padStart(6, "0")}`;
}

const lum = (hex: string): number => {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
};
const mix = (hex: string, to: number, t: number): string => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `#${c.map((x) => hex2((x + (to - x) * t) / 255)).join("")}`;
};

/** A layer colour that can be read on the current background: too dark a colour on a dark page is lightened, too light on a light page is darkened. */
export function readableOn(hex: string | null, dark: boolean): string | null {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const l = lum(hex);
  if (dark && l < 0.18) return mix(hex, 255, Math.min(0.85, (0.18 - l) * 4 + 0.35));
  if (!dark && l > 0.6) return mix(hex, 0, Math.min(0.75, (l - 0.6) * 1.6 + 0.3));
  return hex;
}

/** The colour the layer table gives a layer: a true colour when there is one, else its ACI colour (null = the viewer's own text colour). */
export const layerColor = (l: { aci: number | null; rgb: string | null }): string | null => l.rgb ?? aciToHex(l.aci);
