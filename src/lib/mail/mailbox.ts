import "server-only";
import nodemailer from "nodemailer";
import { closeImap, imapClient } from "./imapClient";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getDecryptedCredentials } from "@/lib/connectors/server";
import { assertPublicHost } from "@/lib/net/safeHost";

// A tenant's OWN mailbox as a two-way mail channel: send over SMTP, read
// replies over IMAP. Backs RFQ "mailbox" mode (config.rfq.mail_mode), and is
// deliberately generic -- any object that later wants a conversation in the
// tenant's own mailbox uses this, not a copy of it.
//
// Two connectors feed it:
//   gmail        the existing Gmail App Password connector (fixed hosts)
//   mail_server  any SMTP/IMAP server: Zoho, cPanel/Exchange IMAP, a hosting
//                provider's mail -- host, ports, username, password
//
// The host is tenant-typed and our server connects to it, so it is checked
// against private/internal addresses before every connection (net/safeHost).

export type MailboxEndpoint = { host: string; port: number; secure: boolean };
export type Mailbox = {
  connectorId: "gmail" | "mail_server";
  address: string;
  user: string;
  pass: string;
  smtp: MailboxEndpoint;
  imap: MailboxEndpoint;
};

function port(v: string | undefined, d: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : d;
}

export async function loadMailbox(admin: SupabaseClient, tenantId: string, connectorId: "gmail" | "mail_server"): Promise<Mailbox | null> {
  const creds = await getDecryptedCredentials(admin, tenantId, connectorId);
  if (!creds) return null;
  if (connectorId === "gmail") {
    if (!creds.email || !creds.app_password) return null;
    return {
      connectorId, address: creds.email, user: creds.email, pass: creds.app_password,
      smtp: { host: "smtp.gmail.com", port: 587, secure: false },
      imap: { host: "imap.gmail.com", port: 993, secure: true },
    };
  }
  // mail_server keeps its non-secret fields in `config`, the password in
  // `credentials`; getDecryptedCredentials only returns the latter.
  const { data } = await admin.from("tenant_connectors").select("config").eq("tenant_id", tenantId).eq("connector_id", "mail_server").maybeSingle();
  const cfg = (data?.config ?? {}) as Record<string, string>;
  if (!cfg.email || !cfg.smtp_host || !cfg.imap_host || !creds.password) return null;
  const smtpPort = port(cfg.smtp_port, 587);
  const imapPort = port(cfg.imap_port, 993);
  return {
    connectorId, address: cfg.email, user: cfg.username || cfg.email, pass: creds.password,
    smtp: { host: cfg.smtp_host, port: smtpPort, secure: smtpPort === 465 },
    imap: { host: cfg.imap_host, port: imapPort, secure: imapPort !== 143 },
  };
}

export type OutgoingMail = {
  fromName: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string;
  /** Extra headers (the Inbox stamps its loop-guard header here). */
  headers?: Record<string, string>;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
};

export async function sendViaMailbox(mb: Mailbox, mail: OutgoingMail): Promise<{ ok: true; messageId: string | null } | { ok: false; error: string }> {
  try {
    await assertPublicHost(mb.smtp.host);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const transporter = nodemailer.createTransport({
    host: mb.smtp.host,
    port: mb.smtp.port,
    secure: mb.smtp.secure,
    auth: { user: mb.user, pass: mb.pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  try {
    const info = await transporter.sendMail({
      from: { name: mail.fromName, address: mb.address },
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      replyTo: mail.replyTo,
      messageId: mail.messageId,
      inReplyTo: mail.inReplyTo,
      references: mail.references,
      headers: mail.headers,
      attachments: mail.attachments,
    });
    return { ok: true, messageId: (info.messageId as string | undefined) ?? mail.messageId ?? null };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "The mail server rejected the send" };
  }
}

export type FetchedAttachment = { filename: string; contentType: string; content: Buffer };
export type FetchedMail = {
  uid: number;
  messageId: string | null;
  inReplyTo: string | null;
  /** The References header, as sent. */
  references: string | null;
  /** The few headers that decide whether a message is an auto-reply or our own (lower-cased names). */
  headers: Record<string, string>;
  from: string | null;
  to: string[];
  subject: string;
  date: string | null;
  text: string;
  html: string | null;
  attachments: FetchedAttachment[];
};

type BodyNode = {
  part?: string;
  type?: string;
  disposition?: string;
  dispositionParameters?: Record<string, string>;
  parameters?: Record<string, string>;
  size?: number;
  childNodes?: BodyNode[];
};

function walk(node: BodyNode, out: { text?: string; html?: string; files: { part: string; filename: string; type: string; size: number }[] }) {
  if (node.childNodes?.length) {
    for (const c of node.childNodes) walk(c, out);
    return;
  }
  const type = (node.type ?? "").toLowerCase();
  const part = node.part ?? "1";
  const filename = node.dispositionParameters?.filename ?? node.parameters?.name ?? null;
  const isAttachment = (node.disposition ?? "").toLowerCase() === "attachment" || (!!filename && !type.startsWith("text/"));
  if (isAttachment && filename) {
    out.files.push({ part, filename, type, size: node.size ?? 0 });
  } else if (type === "text/plain" && !out.text) {
    out.text = part;
  } else if (type === "text/html" && !out.html) {
    out.html = part;
  }
}

/** The headers asked of the server for every message: threading, and the signs of an auto-reply or of our own mail. */
export const FETCHED_HEADERS = [
  "in-reply-to", "references", "auto-submitted", "precedence", "x-auto-response-suppress", "x-autoreply", "x-autorespond",
  "x-bpmsquare-inbox", "return-path", "list-id",
];

/** "Name: value" lines (folded continuations joined) to a map with lower-cased names. First occurrence wins. */
export function parseHeaderBlock(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const unfolded = text.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const m = /^([A-Za-z0-9-]+):\s*(.*)$/.exec(line);
    if (m && !(m[1].toLowerCase() in out)) out[m[1].toLowerCase()] = m[2].trim();
  }
  return out;
}

async function streamToBuffer(stream: NodeJS.ReadableStream, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** How long one mailbox may hold a poller. The pollers read many workspaces' mailboxes in turn, so a slow one must give way. */
export const MAILBOX_TIME_MS = 90_000;
/** How many bytes of mail one run holds in memory, all messages together. Above the 25 MB most mail servers accept for one
 *  message, so a message only loses an attachment when it alone is larger than this. */
export const MAILBOX_RUN_BYTES = 40 * 1024 * 1024;

/**
 * New messages since `lastUid` whose subject passes `wanted` (cheap envelope
 * check first, so unrelated mail is never downloaded). First run (lastUid 0
 * or a changed uidValidity) looks back `firstRunDays` only -- never the whole
 * inbox. Read-only: nothing is flagged, moved or deleted.
 */
export async function fetchNewMail(mb: Mailbox, state: { uidValidity: bigint | null; lastUid: number }, opts: {
  wanted: (subject: string, inReplyTo: string | null, from: string | null) => boolean;
  maxMessages: number;
  maxAttachmentBytes: number;
  firstRunDays: number;
  /** Defaults to MAILBOX_TIME_MS: past it no further message is started, and at one and a half times it the connection is cut. */
  timeLimitMs?: number;
  /** Defaults to MAILBOX_RUN_BYTES: the run stops before the message that would pass it, which is read next time. */
  maxRunBytes?: number;
}): Promise<{ uidValidity: bigint; lastUid: number; messages: FetchedMail[]; skipped: string[] }> {
  await assertPublicHost(mb.imap.host);
  const client = imapClient({
    host: mb.imap.host,
    port: mb.imap.port,
    secure: mb.imap.secure,
    auth: { user: mb.user, pass: mb.pass },
    logger: false,
    socketTimeout: 60_000,
  });
  const messages: FetchedMail[] = [];
  const skipped: string[] = [];
  const limit = opts.timeLimitMs ?? MAILBOX_TIME_MS;
  const stopAt = Date.now() + limit;
  const maxBytes = opts.maxRunBytes ?? MAILBOX_RUN_BYTES;
  let held = 0;
  const cutOff = setTimeout(() => client.close(), limit * 1.5);
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    try {
      const box = client.mailbox as unknown as { uidValidity: bigint; uidNext: number };
      const validity = BigInt(box.uidValidity);
      const fresh = state.uidValidity === null || state.uidValidity !== validity || state.lastUid <= 0;
      let uids: number[];
      const since = new Date(Date.now() - opts.firstRunDays * 86_400_000);
      if (fresh) {
        uids = ((await client.search({ since }, { uid: true })) || []) as number[];
      } else {
        try {
          uids = ((await client.search({ uid: `${state.lastUid + 1}:*` }, { uid: true })) || []) as number[];
        } catch (e) {
          // Some servers refuse the open-ended UID range; fall back to the date search, and the filter below keeps only new mail.
          if (!client.usable) throw e;
          uids = ((await client.search({ since }, { uid: true })) || []) as number[];
        }
        uids = uids.filter((u) => u > state.lastUid);
      }
      uids.sort((a, b) => a - b);
      let lastUid = fresh ? 0 : state.lastUid;
      // Oldest first, bounded: anything past the cap is picked up next run.
      run: for (const [i, uid] of uids.slice(0, opts.maxMessages * 4).entries()) {
        if (i > 0 && Date.now() > stopAt) break; // the rest next run
        // Where the next run starts if this message has to wait for it.
        const before = lastUid;
        lastUid = Math.max(lastUid, uid);
        try {
          const msg = await client.fetchOne(String(uid), { envelope: true, bodyStructure: true, headers: FETCHED_HEADERS }, { uid: true });
          if (!msg || !msg.envelope) continue;
          const subject = msg.envelope.subject ?? "";
          const headerText = msg.headers ? Buffer.from(msg.headers).toString("utf8") : "";
          const headers = parseHeaderBlock(headerText);
          const inReplyTo = /<[^>]+>/.exec(headers["in-reply-to"] ?? "")?.[0] ?? null;
          if (!opts.wanted(subject, inReplyTo, msg.envelope.from?.[0]?.address ?? null)) continue;
          if (messages.length >= opts.maxMessages) { lastUid = uid - 1; break; }

          const parts: { text?: string; html?: string; files: { part: string; filename: string; type: string; size: number }[] } = { files: [] };
          if (msg.bodyStructure) walk(msg.bodyStructure as unknown as BodyNode, parts);
          const files = parts.files.slice(0, 10).filter((f) => f.size <= opts.maxAttachmentBytes * 1.4); // base64 size on the wire
          // Judged first on the sizes the server declares, so a message that will not fit is not downloaded at all.
          if (messages.length && held + files.reduce((sum, f) => sum + f.size * 0.7, 0) > maxBytes) { lastUid = before; break; }
          // A part the server will not hand over is left out and noted; the message itself still arrives.
          const read = async (part: string, limit: number, what: string) => {
            try {
              const dl = await client.download(String(uid), part, { uid: true });
              return dl?.content ? await streamToBuffer(dl.content, limit) : null;
            } catch (e) {
              if (!client.usable) throw e;
              skipped.push(`uid ${uid} ${what}: ${imapErrorText(e)}`);
              return null;
            }
          };
          const text = parts.text ? ((await read(parts.text, 512 * 1024, "text"))?.toString("utf8") ?? "") : "";
          const html = parts.html ? ((await read(parts.html, 1024 * 1024, "html"))?.toString("utf8") ?? null) : null;
          const attachments: FetchedAttachment[] = [];
          let size = text.length + (html?.length ?? 0);
          for (const f of files) {
            const buf = await read(f.part, opts.maxAttachmentBytes, `file ${f.filename}`);
            if (!buf) continue;
            if (held + size + buf.length > maxBytes) {
              // The declared sizes were short: the whole message waits for the next run.
              if (messages.length) { lastUid = before; break run; }
              // Alone it is already too large, and waiting would stop the mailbox here for good.
              skipped.push(`uid ${uid} file ${f.filename}: left out, the message is too large to read in one go`);
              continue;
            }
            size += buf.length;
            attachments.push({ filename: f.filename, contentType: f.type || "application/octet-stream", content: buf });
          }
          held += size;
          const from = msg.envelope.from?.[0]?.address ?? null;
          messages.push({
            uid,
            messageId: msg.envelope.messageId ?? null,
            inReplyTo: inReplyTo ?? msg.envelope.inReplyTo ?? null,
            references: headers["references"] ?? null,
            headers,
            from,
            to: (msg.envelope.to ?? []).map((a) => a.address ?? "").filter(Boolean),
            subject,
            date: msg.envelope.date ? new Date(msg.envelope.date).toISOString() : null,
            text,
            html,
            attachments,
          });
        } catch (e) {
          // One message the server cannot serve must not block the mail behind it; a dead connection still fails the run.
          if (!client.usable) throw e;
          skipped.push(`uid ${uid}: ${imapErrorText(e)}`);
        }
      }
      return { uidValidity: validity, lastUid, messages, skipped };
    } finally {
      lock.release();
    }
  } finally {
    clearTimeout(cutOff);
    await closeImap(client);
  }
}

/** imapflow's own message is often just "Command failed"; the server's reply says why. */
export function imapErrorText(e: unknown): string {
  const err = e as { message?: string; responseText?: string; executedCommand?: string };
  return [err.message, err.responseText, err.executedCommand ? `(${String(err.executedCommand).replace(/\s+/g, " ").slice(0, 80)})` : ""].filter(Boolean).join(" ").slice(0, 300) || "unknown IMAP error";
}

/** Connector test: log in to both servers, send nothing. */
export async function testMailbox(mb: Mailbox): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await assertPublicHost(mb.smtp.host);
    await assertPublicHost(mb.imap.host);
    const transporter = nodemailer.createTransport({
      host: mb.smtp.host, port: mb.smtp.port, secure: mb.smtp.secure,
      auth: { user: mb.user, pass: mb.pass }, connectionTimeout: 15_000,
    });
    await transporter.verify();
    const client = imapClient({ host: mb.imap.host, port: mb.imap.port, secure: mb.imap.secure, auth: { user: mb.user, pass: mb.pass }, logger: false });
    try {
      await client.connect();
    } finally {
      await closeImap(client);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "Could not log in" };
  }
}
