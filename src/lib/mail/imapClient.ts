import { ImapFlow, type ImapFlowOptions } from "imapflow";

// The only place an IMAP connection is made. ImapFlow reports a dead or timed-out socket as an 'error' event; with no
// listener Node treats that as uncaught and exits the whole server process, taking other requests with it.

export function imapClient(options: ImapFlowOptions): ImapFlow {
  const client = new ImapFlow(options);
  client.on("error", (e: Error & { code?: string }) => console.error("imap connection:", e.code ?? "", e.message));
  return client;
}

/** Log out, then drop the socket whatever happened: a connection left open times out long after its job has finished. */
export async function closeImap(client: ImapFlow): Promise<void> {
  try { await client.logout(); } catch { /* best-effort */ }
  client.close();
}
