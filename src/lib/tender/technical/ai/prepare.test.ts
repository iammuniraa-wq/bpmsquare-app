import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { NOTE, READ_LIMITS } from "./limits";
import { chunkText, decodeText, docKind, listedWithoutReading, prepareFile, workbookText } from "./prepare";
import { runReading, UnreadableAnswer } from "./run";

const bytes = (s: string) => new TextEncoder().encode(s);
const pdf = (pages: number, extra = "") => bytes(`%PDF-1.7\n1 0 obj << /Type /Pages /Count ${pages} >> endobj\n${extra}\n%%EOF`);

describe("what a file is", () => {
  it("is told by its name first, then its type", () => {
    expect(docKind("ITB.PDF", null)).toBe("pdf");
    expect(docKind("scope.docx", null)).toBe("docx");
    expect(docKind("matrix.xlsx", null)).toBe("xlsx");
    expect(docKind("list.csv", null)).toBe("text");
    for (const n of ["plan.dwg", "plan.dxf", "photo.jpg", "model.ifc"]) expect(docKind(n, null)).toBe("drawing");
    expect(docKind("old.doc", "application/msword")).toBe("legacy");
    expect(docKind("pack.zip", null)).toBe("archive");
    expect(docKind("setup.exe", "application/pdf")).toBe("unknown");
    expect(docKind("noextension", "application/pdf")).toBe("pdf");
  });

  it("is listed from its row alone when it will not be sent", () => {
    expect(listedWithoutReading("drawing", 10)).toBe(NOTE.drawing);
    expect(listedWithoutReading("legacy", 10)).toBe(NOTE.legacy);
    expect(listedWithoutReading("pdf", READ_LIMITS.pdfBytes + 1)).toBe(NOTE.tooBig);
    expect(listedWithoutReading("docx", READ_LIMITS.officeBytes + 1)).toBe(NOTE.tooBig);
    expect(listedWithoutReading("pdf", 10)).toBeNull();
    expect(listedWithoutReading("text", READ_LIMITS.pdfBytes * 2)).toBeNull();
  });
});

describe("long text", () => {
  it("is cut at a line boundary and loses nothing while it fits", () => {
    const text = Array.from({ length: 30 }, (_, i) => `line ${i} of the document`).join("\n");
    const r = chunkText(text, 100, 20);
    expect(r.chunks.join("")).toBe(text);
    expect(r.readShare).toBe(1);
    for (const c of r.chunks.slice(0, -1)) expect(c.endsWith("\n")).toBe(true);
    for (const c of r.chunks) expect(c.length).toBeLessThanOrEqual(100);
  });

  it("is read only up to the number of parts, and says what share that was", () => {
    const r = chunkText("x".repeat(1000), 100, 4);
    expect(r.chunks).toHaveLength(4);
    expect(r.readShare).toBe(0.4);
  });

  it("becomes plain-text document parts, with a note when the end was left out", async () => {
    const short = await prepareFile("a.txt", "text", bytes("Submit two envelopes."));
    expect(short).toMatchObject({ outcome: "send", note: null, pages: null });
    if (short.outcome !== "send") throw new Error("not sent");
    expect(short.parts[0].blocks[0]).toMatchObject({ type: "document", source: { type: "text", media_type: "text/plain", data: "Submit two envelopes." } });
    const long = await prepareFile("b.txt", "text", bytes("word ".repeat(READ_LIMITS.chunkChars)));
    if (long.outcome !== "send") throw new Error("not sent");
    expect(long.parts).toHaveLength(READ_LIMITS.maxChunks);
    expect(long.note).toMatch(/^Read in part/);
  });

  it("reads UTF-16 and refuses bytes that are not text", () => {
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0x00]))).toBe("A");
    expect(decodeText(new Uint8Array([0x41, 0x00, 0x42]))).toBeNull();
  });
});

describe("PDFs and the files that cannot be read", () => {
  it("sends a PDF as a document block with its page count", async () => {
    const r = await prepareFile("itb.pdf", "pdf", pdf(12));
    expect(r).toMatchObject({ outcome: "send", pages: 12 });
    if (r.outcome !== "send") throw new Error("not sent");
    expect(r.parts[0].text).toBeNull();
    expect(r.parts[0].blocks[0]).toMatchObject({ type: "document", source: { type: "base64", media_type: "application/pdf" } });
  });

  it("lists a PDF with too many pages and fails a locked or broken one", async () => {
    expect(await prepareFile("a.pdf", "pdf", pdf(READ_LIMITS.pdfPages + 1))).toEqual({ outcome: "listed", note: "Too big to read: split it", pages: READ_LIMITS.pdfPages + 1 });
    expect(await prepareFile("a.pdf", "pdf", pdf(2, "trailer << /Encrypt 5 0 R >>"))).toMatchObject({ outcome: "failed", note: "Password protected" });
    expect(await prepareFile("a.pdf", "pdf", bytes("hello"))).toMatchObject({ outcome: "failed", note: NOTE.notPdf });
    expect(await prepareFile("a.pdf", "pdf", new Uint8Array())).toMatchObject({ outcome: "failed", note: NOTE.empty });
    expect(await prepareFile("a.docx", "docx", bytes("not a zip"))).toMatchObject({ outcome: "failed", note: NOTE.damaged });
    expect(await prepareFile("a.dwg", "drawing", bytes("AC1032"))).toMatchObject({ outcome: "listed", note: NOTE.drawing });
  });

  it("reads a workbook past the estimator's 200 rows", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Matrix");
    for (let i = 1; i <= 450; i++) ws.addRow([`R${i}`, "Provide evidence", i]);
    const r = await workbookText(new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(r.truncated).toBe(false);
    expect(r.text).toContain('Sheet "Matrix":');
    expect(r.text).toContain("R450 | Provide evidence | 450");
  });
});

describe("the calls of one file", () => {
  const part = (text: string) => ({ text, blocks: [] });
  const answer = (quote: string) => ({ doc_type: "Scope", summary: quote, ask_hint: "none", items: [{ kind: "task", title: quote, quote, page: 0 }] });
  const input = { departments: [], pages: null };

  it("makes one call per part and checks each quote against that part", async () => {
    const asked: string[] = [];
    const r = await runReading(async (prompt) => { asked.push(prompt); return answer("first part words"); }, [part("first part words"), part("second part words")], input);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain("part 2 of 2");
    expect(r.reading.items.map((i) => i.source_checked)).toEqual([true, false]);
    expect([r.partsRead, r.partsTotal]).toEqual([2, 2]);
  });

  it("fails when the first part fails or is not an answer", async () => {
    await expect(runReading(async () => { throw new Error("down"); }, [part("a")], input)).rejects.toThrow("down");
    await expect(runReading(async () => ({ nonsense: true }), [part("a")], input)).rejects.toThrow(UnreadableAnswer);
  });

  it("keeps what was read when a later part fails, or when time is up", async () => {
    let n = 0;
    const failing = await runReading(async () => { if (++n > 1) throw new Error("over budget"); return answer("words here"); }, [part("a"), part("b"), part("c")], input);
    expect([failing.partsRead, failing.partsTotal, n]).toEqual([1, 3, 2]);
    let clock = 0;
    const slow = await runReading(async () => { clock += READ_LIMITS.startNoPartAfterMs + 1; return answer("words here"); }, [part("a"), part("b")], input, () => clock);
    expect(slow.partsRead).toBe(1);
  });
});
