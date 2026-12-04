import localFont from "next/font/local";

// Nova's own type system (owner decision 2026-08-23, from the design canvas
// proposal at .../artifact/99e32596-ed92-473f-b026-2efa37d2f38a) — display
// face for headings/wordmarks, body face for everything else. Scoped to
// [data-nova="true"] only (globals.css); the rest of the app is untouched.
// Served from the repo (latin, variable, SIL OFL), as Inter is (interFont.ts): the
// google loader failed builds intermittently, so a build never depends on Google.
export const novaDisplay = localFont({
  src: [{ path: "./fonts/space-grotesk-latin-variable.woff2", weight: "600 700", style: "normal" }],
  variable: "--font-nova-display",
  display: "swap",
});

export const novaBody = localFont({
  src: [{ path: "./fonts/dm-sans-latin-variable.woff2", weight: "300 600", style: "normal" }],
  variable: "--font-nova-body",
  display: "swap",
});
