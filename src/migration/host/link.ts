import { assertSafeHttpsUrl, fetchPublic } from "@/lib/net/safeHost";

// A link to a document store is a file the server collects (section 8 of docs/design/migration-no-gaps.md). Only an address an admin typed is
// read; nothing found inside a document is followed. Every message thrown here is meant for the person.

export const MAX_LINK_BYTES = 25 * 1024 * 1024;
export const LINK_TIMEOUT_MS = 30_000;
const MAX_LINK_CHARS = 2000;
const KNOWN = /\.(pdf|docx|xlsx|xlsm|csv|tsv|txt|zip)$/i;

export const SIGN_IN_PAGE = "The link opens a sign-in page. Share it with anyone who has the link, or connect Microsoft 365.";

export type LinkedFile = { name: string; bytes: Uint8Array; store: string; host: string };
export type ResolvedLink = { url: string; store: string; fallback: string | null };

export async function assertLink(raw: string): Promise<URL> {
  const text = raw.trim();
  if (text.length > MAX_LINK_CHARS) throw new Error("The link is too long");
  const url = await assertSafeHttpsUrl(text);
  if (url.username || url.password) throw new Error("Take the user name and password out of the link");
  if (url.port) throw new Error("The link must not name a port");
  return url;
}

const under = (host: string, domain: string): boolean => host === domain || host.endsWith(`.${domain}`);

/** The address the bytes are collected from. Pure: nothing is asked of the network. */
export function resolveLink(url: URL): ResolvedLink {
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  if (under(host, "sharepoint.com")) throw new Error("SharePoint links need a Microsoft 365 connection, which is not available yet. Download the file and drop it.");
  if (host === "1drv.ms" || host === "onedrive.live.com") throw new Error("A personal OneDrive link cannot be read. Download the file and drop it.");
  if (host === "drive.google.com" || host === "docs.google.com") {
    if (path.includes("/folders/")) throw new Error("A folder link cannot be read. Give the link of one file.");
    const id = /\/d\/([A-Za-z0-9_-]{10,})/.exec(path)?.[1] ?? url.searchParams.get("id");
    if (!id || !/^[A-Za-z0-9_-]{10,}$/.test(id)) throw new Error("This Google link does not name a file");
    if (path.startsWith("/spreadsheets/")) return { url: `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`, store: "Google Sheets", fallback: "sheet.xlsx" };
    if (path.startsWith("/document/")) return { url: `https://docs.google.com/document/d/${id}/export?format=docx`, store: "Google Docs", fallback: "document.docx" };
    // UNVERIFIED: what Google answers for a file above its virus-scan size.
    return { url: `https://drive.google.com/uc?export=download&id=${id}`, store: "Google Drive", fallback: null };
  }
  if (under(host, "dropbox.com")) {
    const u = new URL(url);
    u.searchParams.set("dl", "1");
    return { url: u.toString(), store: "Dropbox", fallback: null };
  }
  if (under(host, "box.com")) {
    // UNVERIFIED: the form of Box's direct link.
    if (!path.startsWith("/shared/static/")) throw new Error("Box needs the direct link to the file (it contains /shared/static/)");
    return { url: url.toString(), store: "Box", fallback: null };
  }
  if (!KNOWN.test(path)) throw new Error("The link must end in a file the cockpit reads (pdf, docx, xlsx, csv, txt or zip)");
  return { url: url.toString(), store: "Web", fallback: null };
}

const lastPart = (path: string): string => {
  const p = path.split("/").filter(Boolean).pop() ?? "";
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};

function fileName(res: Response, link: ResolvedLink, typed: URL): string {
  const d = res.headers.get("content-disposition") ?? "";
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(d)?.[1];
  let name = "";
  if (star) {
    try { name = decodeURIComponent(star.trim().replace(/^"|"$/g, "")); } catch { name = ""; }
  }
  name ||= /filename="?([^";]+)"?/i.exec(d)?.[1]?.trim() ?? "";
  name = (name.split(/[\\/]/).pop() ?? "").slice(-150);
  if (KNOWN.test(name)) return name;
  const fromPath = lastPart(typed.pathname).slice(-150);
  if (KNOWN.test(fromPath)) return fromPath;
  if (link.fallback) return link.fallback;
  throw new Error("The store did not name the file, so its kind is not known. Download it and drop the file.");
}

/** The body as far as the limit. content-length is not trusted. */
async function limited(res: Response, max: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new Error("The file is larger than 25 MB.");
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export async function readLink(raw: string, o: { maxBytes?: number; timeoutMs?: number } = {}): Promise<LinkedFile> {
  const typed = await assertLink(raw);
  const link = resolveLink(typed);
  const signal = AbortSignal.timeout(o.timeoutMs ?? LINK_TIMEOUT_MS);
  try {
    const res = await fetchPublic(link.url, { signal }, { maxRedirects: 5 });
    const html = (res.headers.get("content-type") ?? "").toLowerCase().includes("text/html");
    if (res.status === 401 || res.status === 403 || (res.ok && html)) throw new Error(SIGN_IN_PAGE);
    if (!res.ok) throw new Error(`The store answered ${res.status}. Check that the link still works.`);
    const bytes = await limited(res, o.maxBytes ?? MAX_LINK_BYTES);
    const start = new TextDecoder().decode(bytes.subarray(0, 200)).replace(/^\uFEFF/, "").trimStart().toLowerCase();
    if (start.startsWith("<!doctype") || start.startsWith("<html")) throw new Error(SIGN_IN_PAGE);
    if (!bytes.length) throw new Error("The link gave an empty file");
    return { name: fileName(res, link, typed), bytes, store: link.store, host: typed.hostname.toLowerCase() };
  } catch (e) {
    if (signal.aborted) throw new Error("The store took too long to answer");
    // A network failure carries an internal message that helps nobody.
    if (e instanceof TypeError) throw new Error("The address could not be reached");
    throw e;
  }
}
