import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchNewMail, type Mailbox } from "./mailbox";

vi.mock("@/lib/net/safeHost", () => ({ assertPublicHost: async () => {} }));

// The pollers read every workspace's mailbox from one server process, so a broken mailbox may cost only its own turn.

type Reply = (tag: string, cmd: string, socket: net.Socket) => void;
const servers: net.Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.close(); });

async function fakeImap(reply: Reply) {
  const open = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    open.add(socket);
    socket.on("close", () => open.delete(socket));
    socket.on("error", () => {});
    socket.write("* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN SASL-IR] ready\r\n");
    socket.on("data", (d) => {
      for (const line of d.toString().split("\r\n").filter(Boolean)) {
        const [tag, cmd = ""] = line.split(" ");
        reply(tag, cmd.toUpperCase(), socket);
      }
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as net.AddressInfo).port;
  const mailbox = { address: "a@b.test", user: "u", pass: "p", imap: { host: "127.0.0.1", port, secure: false }, smtp: { host: "127.0.0.1", port, secure: false } } as unknown as Mailbox;
  return { mailbox, open };
}

const opts = { wanted: () => true, maxMessages: 5, maxAttachmentBytes: 1000, firstRunDays: 1 };
const state = { uidValidity: null, lastUid: 0 };
const settle = () => new Promise((done) => setTimeout(done, 200));
const ok: Reply = (tag, cmd, s) => {
  if (cmd === "CAPABILITY") s.write("* CAPABILITY IMAP4rev1 AUTH=PLAIN SASL-IR\r\n");
  s.write(`${tag} OK done\r\n`);
};

describe("a broken mailbox", () => {
  it("with a rejected password fails its own read and leaves no connection behind", async () => {
    const { mailbox, open } = await fakeImap((tag, cmd, s) => {
      if (cmd === "AUTHENTICATE" || cmd === "LOGIN") s.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
      else ok(tag, cmd, s);
    });
    await expect(fetchNewMail(mailbox, state, opts)).rejects.toThrow();
    await settle();
    expect(open.size).toBe(0);
  });

  it("that stops answering is cut off at the time limit", async () => {
    const { mailbox, open } = await fakeImap((tag, cmd, s) => {
      if (cmd !== "SELECT" && cmd !== "EXAMINE") ok(tag, cmd, s);
    });
    const started = Date.now();
    await expect(fetchNewMail(mailbox, state, { ...opts, timeLimitMs: 400 })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(3000);
    await settle();
    expect(open.size).toBe(0);
  });
});
