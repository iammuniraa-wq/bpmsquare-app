import { describe, expect, it, vi } from "vitest";
import { fetchNewMail, type Mailbox } from "./mailbox";

// The attachments of one run are held in memory together, in a process every workspace shares.

type Mail = { uid: number; files: { bytes: number; declared?: number }[] };
let inbox: Mail[] = [];
let downloads = 0;

vi.mock("@/lib/net/safeHost", () => ({ assertPublicHost: async () => {} }));
vi.mock("./imapClient", () => ({
  closeImap: async () => {},
  imapClient: () => ({
    usable: true,
    mailbox: { uidValidity: BigInt(7), uidNext: 100 },
    connect: async () => {},
    close: () => {},
    getMailboxLock: async () => ({ release: () => {} }),
    search: async () => inbox.map((m) => m.uid),
    fetchOne: async (uid: string) => {
      const mail = inbox.find((m) => m.uid === Number(uid))!;
      return {
        envelope: { subject: `m${uid}`, from: [{ address: "a@b.test" }], to: [] },
        bodyStructure: {
          childNodes: mail.files.map((f, i) => ({ part: String(i + 1), type: "application/pdf", disposition: "attachment", dispositionParameters: { filename: `f${i}.pdf` }, size: f.declared ?? f.bytes })),
        },
      };
    },
    download: async (uid: string, part: string) => {
      downloads++;
      const file = inbox.find((m) => m.uid === Number(uid))!.files[Number(part) - 1];
      return { content: (async function* () { yield Buffer.alloc(file.bytes); })() };
    },
  }),
}));

const mailbox = { imap: { host: "mail.test", port: 993, secure: true } } as unknown as Mailbox;
const run = (lastUid: number) => fetchNewMail(mailbox, { uidValidity: BigInt(7), lastUid }, { wanted: () => true, maxMessages: 10, maxAttachmentBytes: 1000, firstRunDays: 1, maxRunBytes: 1500 });
const uids = (r: Awaited<ReturnType<typeof run>>) => r.messages.map((m) => m.uid);

describe("one run's memory", () => {
  it("stops before the message that would not fit, and the next run takes it", async () => {
    inbox = [1, 2, 3].map((n) => ({ uid: 10 + n, files: [{ bytes: 900 }] }));
    downloads = 0;
    const first = await run(10);
    expect(uids(first)).toEqual([11]);
    expect(first.lastUid).toBe(11);
    expect(downloads).toBe(1);
    const second = await run(first.lastUid);
    expect(uids(second)).toEqual([12]);
    expect(uids(await run(second.lastUid))).toEqual([13]);
  });

  it("puts a message back when the server declared it smaller than it is", async () => {
    inbox = [{ uid: 11, files: [{ bytes: 900 }] }, { uid: 12, files: [{ bytes: 900, declared: 10 }] }];
    const first = await run(10);
    expect(uids(first)).toEqual([11]);
    expect(first.lastUid).toBe(11);
  });

  it("a message too large by itself arrives without what does not fit, and is not met again", async () => {
    inbox = [{ uid: 11, files: [{ bytes: 900 }, { bytes: 900 }, { bytes: 100 }] }, { uid: 12, files: [] }];
    const r = await run(10);
    expect(uids(r)).toEqual([11, 12]);
    expect(r.messages[0].attachments.map((a) => a.filename)).toEqual(["f0.pdf", "f2.pdf"]);
    expect(r.skipped).toEqual([expect.stringContaining("f1.pdf")]);
    expect(r.lastUid).toBe(12);
  });
});
