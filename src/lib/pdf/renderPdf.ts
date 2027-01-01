import "server-only";
import type { Browser, Page } from "puppeteer-core";

// The ONE place headless Chromium is launched to make a PDF (PDF redesign, slice 0). Every PDF route and builder in
// the product goes through renderPdf: the Vercel-vs-local executable choice, the "shell" headless mode, the request
// allow-list for HTML we build ourselves, the font/image settle, the page options and the browser close live here and
// nowhere else.
//
// "No visible change" is the contract of this slice: the callers still pass exactly the page options they always used
// (A4, background printing, their own margin set, no header or footer template). Margins are therefore a parameter, not
// a default; do not "unify" them here.
//
// ONE DOCUMENT PER CALL. A call takes one source (one print page or one HTML string) and returns the bytes of one PDF.
// A quote and an order are never mixed in one file: to print two documents, call this twice.

export type PdfMargin = { top: string; right: string; bottom: string; left: string };

export type RenderPdfSource =
  /** A print page the browser navigates to. `cookie` forwards the caller's session to a login-gated page; a public,
   *  token-gated page needs none. */
  | { kind: "url"; url: string; cookie?: string }
  /** An HTML string (already escaped by its builder). `cookie` is sent with any sub-request the markup makes. */
  | { kind: "html"; html: string; cookie?: string; timeoutMs?: number };

/** The page frame of a workspace that chose one (src/lib/pdf/frame.ts): paper size, margins and the running header and footer
 *  the browser draws on every page. Absent = today's options exactly. */
export type RenderPdfFrame = {
  pageFormat: "A4" | "Letter";
  marginsMm: { top: number; right: number; bottom: number; left: number };
  headerHtml: string;
  footerHtml: string;
};

export type RenderPdfSpec = {
  source: RenderPdfSource;
  /** When set, replaces `margin` and the paper size, and prints the running header and footer. */
  frame?: RenderPdfFrame | null;
  margin: PdfMargin;
  /** A paper of this size instead of A4 (labels). */
  pageSize?: { widthMm: number; heightMm: number };
  /** Wait for webfonts and for every image to finish decoding before printing (the print pages need this; the
   *  string-built documents never had it). */
  settle: boolean;
  /** Replace `margin.bottom` with the footer band the print page measured and published on
   *  document.documentElement.dataset.footerMarginMm (the quotation's pinned footer). */
  footerAwareBottomMargin?: boolean;
  /** Request allow-list. When set, every request the page makes is passed through it and the rest are aborted.
   *  An "html" source without one may load data: URIs only. A "url" source without one is not intercepted. */
  allowRequest?: (url: string) => boolean;
  /** Called with each URL the allow-list aborted. */
  onBlocked?: (url: string) => void;
};

/** The print page answered with an error status. Callers turn this into their own 502 response. */
export class PdfNavigationError extends Error {
  readonly status = 502;
  constructor() {
    super("Failed to render the document for PDF");
    this.name = "PdfNavigationError";
  }
}

// One Chromium takes hundreds of MB and the instance is shared by every workspace (one PDF route is a signed public link),
// so only a few run at once and only a few may wait. The numbers fit the routes' 60 second limit.
export const PDF_LIMITS = { running: 2, waiting: 10, waitingPerSite: 5, waitMs: 25_000, renderMs: 50_000 };

export class PdfBusyError extends Error {
  readonly status = 503;
  constructor() {
    super("PDF generation is busy right now. Please try again in a minute.");
    this.name = "PdfBusyError";
  }
}

// Counts only: nothing of any workspace's data is held here.
let running = 0;
const waiting: { site: string; start: () => void }[] = [];

function release(): void {
  const next = waiting.shift();
  if (next) next.start();
  else running--;
}

/** A turn at the browser, or PdfBusyError. `site` is the host being printed, so one workspace cannot fill the whole line. */
function takeTurn(site: string): Promise<void> {
  if (running < PDF_LIMITS.running) {
    running++;
    return Promise.resolve();
  }
  if (waiting.length >= PDF_LIMITS.waiting || waiting.filter((w) => w.site === site).length >= PDF_LIMITS.waitingPerSite) {
    return Promise.reject(new PdfBusyError());
  }
  return new Promise((resolve, reject) => {
    const entry = { site, start: () => { clearTimeout(timer); resolve(); } };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(entry), 1);
      reject(new PdfBusyError());
    }, PDF_LIMITS.waitMs);
    waiting.push(entry);
  });
}

const siteOf = (source: RenderPdfSource): string => {
  if (source.kind !== "url") return "html";
  try { return new URL(source.url).host; } catch { return "url"; }
};

async function closeBrowser(browser: Browser): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hung = new Promise<"hung">((resolve) => { timer = setTimeout(() => resolve("hung"), 5_000); });
  const how = await Promise.race([browser.close().then(() => "closed" as const, () => "closed" as const), hung]);
  clearTimeout(timer);
  if (how === "hung") browser.process?.()?.kill("SIGKILL");
}

// The caller's session goes to the app's own origin and nowhere else. A header set on the page would ride along on every
// request it makes, including an image on a host a workspace admin typed in as a logo, which hands that host the session.
// A browser cookie bound to the origin is sent only there.
export function sessionCookiesFor(source: RenderPdfSource): { name: string; value: string; url: string }[] {
  if (!source.cookie) return [];
  const raw = source.kind === "url" ? source.url : /<base\s+href="([^"]+)"/i.exec(source.html)?.[1];
  if (!raw) return [];
  let origin: string;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return [];
    origin = u.origin;
  } catch {
    return [];
  }
  return source.cookie.split(";").map((p) => p.trim()).flatMap((p) => {
    const i = p.indexOf("=");
    return i > 0 ? [{ name: p.slice(0, i), value: p.slice(i + 1), url: origin }] : [];
  });
}

/** Nothing loads except data: URIs and https from the named hosts (the storage host a workspace's logo lives on). */
export function allowHostsRule(hosts: string[]): (url: string) => boolean {
  const allow = new Set(hosts.map((h) => h.toLowerCase()));
  return (url) => {
    if (url.startsWith("data:")) return true;
    if (url.startsWith("https://")) {
      try { return allow.has(new URL(url).hostname.toLowerCase()); } catch { return false; }
    }
    return false;
  };
}

/** Launch the right Chromium for the environment: the Sparticuz "headless shell" build on Vercel (it requires the
 *  "shell" mode, not a boolean), full puppeteer locally. */
export async function launchBrowser(): Promise<Browser> {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    const chromium = (await import("@sparticuz/chromium")).default;
    const puppeteer = await import("puppeteer-core");
    return puppeteer.launch({
      args: await puppeteer.defaultArgs({ args: chromium.args, headless: "shell" }),
      executablePath: await chromium.executablePath(),
      headless: "shell",
    });
  }
  const puppeteer = await import("puppeteer");
  return puppeteer.launch({ headless: "shell" }) as unknown as Promise<Browser>;
}

/** Webfonts and images land asynchronously, and either one landing late shifts the layout after the snapshot. */
async function settlePage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 8000))]);
  });
  await page.evaluate(async () => {
    const withTimeout = (p: Promise<unknown>, ms: number) => Promise.race([p, new Promise((resolve) => setTimeout(resolve, ms))]);
    await Promise.all(
      Array.from(document.images).map((img) => {
        const ready = img.complete
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              img.addEventListener("load", () => resolve(), { once: true });
              img.addEventListener("error", () => resolve(), { once: true });
            });
        return withTimeout(ready.then(() => img.decode().catch(() => {})), 8000);
      }),
    );
  });
}

/** The quotation print page measures its own pinned footer and publishes the band it needs. Wait for the SETTLED value
 *  (footerMarginReady is set after fonts.ready and a re-measure), then read it; measure directly only if it never came. */
async function publishedFooterMarginMm(page: Page): Promise<number> {
  await page.waitForFunction(() => document.documentElement.dataset.footerMarginReady != null, { timeout: 8000 }).catch(() => {});
  const published = await page.evaluate(() => {
    const v = document.documentElement.dataset.footerMarginMm;
    return v ? Number(v) : null;
  });
  return published ?? await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".doc-footer");
    const heightMm = el ? el.getBoundingClientRect().height / 96 * 25.4 : 0;
    return Math.min(60, Math.max(20, Math.ceil(heightMm) + 10));
  });
}

// The return type is inferred on purpose: Buffer<ArrayBuffer> is what Response bodies accept.
export async function renderPdf(spec: RenderPdfSpec) {
  await takeTurn(siteOf(spec.source));
  let browser: Browser | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let late = false;
  try {
    const print = async () => {
      const opened = await launchBrowser();
      // Launched after the time was up: nobody is left to close it.
      if (late) { await closeBrowser(opened); throw new PdfBusyError(); }
      browser = opened;
      return printWith(opened, spec);
    };
    const timeUp = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { late = true; reject(new PdfBusyError()); }, PDF_LIMITS.renderMs);
    });
    return await Promise.race([print(), timeUp]);
  } finally {
    clearTimeout(timer);
    if (browser) await closeBrowser(browser);
    release();
  }
}

async function printWith(browser: Browser, spec: RenderPdfSpec) {
  const page = await browser.newPage();

  const { source } = spec;
  const rule = spec.allowRequest ?? (source.kind === "html" ? allowHostsRule([]) : undefined);
  if (rule) {
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const url = req.url();
      if (rule(url)) req.continue();
      else {
        spec.onBlocked?.(url);
        req.abort();
      }
    });
  }
  const cookies = sessionCookiesFor(source);
  if (cookies.length) await page.setCookie(...cookies);

  if (source.kind === "url") {
    const res = await page.goto(source.url, { waitUntil: "networkidle0" });
    if (!res || !res.ok()) throw new PdfNavigationError();
  } else {
    await page.setContent(source.html, { waitUntil: "load", ...(source.timeoutMs !== undefined ? { timeout: source.timeoutMs } : {}) });
  }

  if (spec.settle) await settlePage(page);

  if (spec.frame) {
    const f = spec.frame;
    const pdf = await page.pdf({
      format: f.pageFormat,
      printBackground: true,
      margin: { top: `${f.marginsMm.top}mm`, bottom: `${f.marginsMm.bottom}mm`, left: `${f.marginsMm.left}mm`, right: `${f.marginsMm.right}mm` },
      displayHeaderFooter: true,
      headerTemplate: f.headerHtml,
      footerTemplate: f.footerHtml,
    });
    return Buffer.from(pdf);
  }

  const bottom = spec.footerAwareBottomMargin ? `${await publishedFooterMarginMm(page)}mm` : spec.margin.bottom;
  const pdf = await page.pdf({
    ...(spec.pageSize ? { width: `${spec.pageSize.widthMm}mm`, height: `${spec.pageSize.heightMm}mm` } : { format: "A4" as const }),
    printBackground: true,
    margin: { top: spec.margin.top, bottom, left: spec.margin.left, right: spec.margin.right },
    displayHeaderFooter: false,
  });
  return Buffer.from(pdf);
}
