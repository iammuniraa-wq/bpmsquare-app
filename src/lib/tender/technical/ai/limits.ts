// The limits of the AI document reader (docs/design/technical-bid.md). PURE: constants only.

export const READ_SURFACE = "tender_bid_read";

export const READ_LIMITS = {
  /** A model request is capped at 32 MB and base64 adds a third. */
  pdfBytes: 20 * 1024 * 1024,
  /** A PDF page is roughly 2,000 to 3,000 tokens, so 100 pages is already a sixth of the default monthly allowance. */
  pdfPages: 100,
  /** When the page count cannot be read from the bytes, the size is the cap. */
  pdfBytesUnknownPages: 8 * 1024 * 1024,
  /** Word and Excel are unzipped in memory. */
  officeBytes: 15 * 1024 * 1024,
  chunkChars: 60_000,
  maxChunks: 4,
  maxSheets: 30,
  maxRowsPerSheet: 3_000,
  maxColumns: 60,
  /** No further part is started after this long, so the answer is saved before the route's own time limit. */
  startNoPartAfterMs: 150_000,
  itemsPerFile: 60,
  /** Model calls per tender per day (a long text file takes one call per part). */
  callsPerDealPerDay: 400,
  maxTokens: 16_000,
  maxDepartments: 50,
  /** A claim older than the route's maxDuration belongs to a request that died. */
  claimStaleMs: 6 * 60_000,
} as const;

/** The state_note a file carries while it is being read: the claim that stops a second request reading it at the same time. */
export const READING_NOTE = "Being read now";

export const NOTE = {
  tooBig: "Too big to read: split it",
  drawing: "Drawing: not measured",
  legacy: "Old file format: save it as PDF, Word (.docx) or Excel (.xlsx)",
  archive: "Compressed folder: upload the files inside it",
  slides: "Presentation: not read. Save it as PDF",
  unknown: "This kind of file is not read: open it yourself",
  password: "Password protected",
  empty: "The file is empty",
  notPdf: "This is not a readable PDF",
  damaged: "Password protected or damaged",
  noText: "No text found: open it yourself",
  notText: "This is not a readable text file",
  unopened: "The file could not be opened",
} as const;

export const CONSENT_MESSAGE = "AI reading is not switched on for this tender. The deal owner or a workspace admin can allow it.";
export const BUSY_MESSAGE = "This file is already being read. Try again in a few minutes.";
export const DAILY_CAP_MESSAGE = `This tender reached today's reading limit (${READ_LIMITS.callsPerDealPerDay} reads). Try again tomorrow.`;
