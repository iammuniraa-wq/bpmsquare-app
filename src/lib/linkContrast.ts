// The link colour is the tenant accent mixed toward dark ink (`--link`, globals.css), because the default accent
// (#378add) is only ~3.5:1 on white, below the AA floor for text. These helpers hold the arithmetic so a test can
// prove the mix clears 4.5:1; the percentages must match the `--link` declarations in globals.css.

/** Share of the accent kept in light mode (the rest is dark ink). */
export const LINK_ACCENT_SHARE_LIGHT = 60;
/** Share of the accent kept in dark mode (the rest is white). */
export const LINK_ACCENT_SHARE_DARK = 60;
export const LINK_INK_LIGHT = "#0b1a2b";
export const LINK_INK_DARK = "#ffffff";

function parseHex(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((x) => x + x).join("") : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** color-mix(in srgb, a share%, b): linear in sRGB channel values, like the CSS function. */
export function mixHex(a: string, b: string, sharePct: number): string {
  const [A, B] = [parseHex(a), parseHex(b)];
  const ch = A.map((v, i) => Math.round((v * sharePct + B[i] * (100 - sharePct)) / 100));
  return "#" + ch.map((v) => v.toString(16).padStart(2, "0")).join("");
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours. */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function linkColorLight(accent: string): string { return mixHex(accent, LINK_INK_LIGHT, LINK_ACCENT_SHARE_LIGHT); }
export function linkColorDark(accent: string): string { return mixHex(accent, LINK_INK_DARK, LINK_ACCENT_SHARE_DARK); }
