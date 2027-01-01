// Code 128, code sets B and C. Pure: text in, bar widths or SVG out.

// Widths of bar, space, bar, space, bar, space per symbol value 0..105, then the stop symbol.
export const PATTERNS = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 " +
  "221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 " +
  "231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
  "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 " +
  "114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

const START_B = 104;
const START_C = 105;
const STOP = 106;

/** Symbol values including start, checksum and stop. Digits in even number use set C, everything else set B. */
export function code128Values(text: string): number[] {
  if (!text) throw new Error("Nothing to encode");
  const digits = /^(\d\d)+$/.test(text);
  if (!digits && !/^[\x20-\x7e]+$/.test(text)) throw new Error("Only plain letters, digits and signs fit in a bar code");
  const data = digits ? (text.match(/\d\d/g) as string[]).map(Number) : [...text].map((c) => c.charCodeAt(0) - 32);
  const start = digits ? START_C : START_B;
  const check = data.reduce((s, v, i) => s + v * (i + 1), start) % 103;
  return [start, ...data, check, STOP];
}

/** Module widths, starting with a bar and alternating. */
export function code128Widths(text: string): number[] {
  return code128Values(text).flatMap((v) => [...PATTERNS[v]].map(Number));
}

/** Bars scaled to the box it is placed in, with the ten module quiet zone on both sides. */
export function code128Svg(text: string): string {
  const widths = code128Widths(text);
  let x = 10;
  let d = "";
  widths.forEach((w, i) => {
    if (i % 2 === 0) d += `M${x} 0h${w}v10h-${w}z`;
    x += w;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + 10} 10" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="${d}" fill="black"/></svg>`;
}
