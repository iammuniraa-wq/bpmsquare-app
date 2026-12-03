// The explanations the technical-bid screens keep behind an "i" (bpmsquarecore 6b). One place, so tips.test.ts holds every text to the
// InfoTip limit: two sentences, 160 characters. The screens never print these as running text.

export const BID_TIPS = {
  kind: "Choose what the client asks for and how big the bid is. You can change it later and nothing already entered is lost.",
  passMark: "The technical score the client requires, if the documents state one. It is drawn as a line on the score bars.",
  ready: "Requirements a person has marked ready, out of all listed.",
  points: "Points of the requirements marked ready, against the client's pass mark.",
  mandatory: "Requirements the client says must be in the bid. The bid cannot be sent while one is not ready.",
  late: "Requirements that are not ready after their due date.",
  attention: "What is late, waiting for a decision or still unread on this bid.",
  keyDates: "Dates from the client's documents or added by hand, plus the bid end date.",
  team: "People on the deal team or with work on this bid, and how much each still has open.",
  aiReading: "AI reads a document only after the deal owner or an admin allows it for this tender. It suggests; a person decides.",
  documents: "The client's files for this tender, up to 50 MB each. Drawings, pictures and very large files are listed but not read.",
  addendumNo: "Set it when the files are a change the client sent. Leave it empty for the original documents.",
  suggestions: "What was found in the documents. Nothing is accepted and nobody is told until you assign it.",
  sourceCheck: "The words were not found in the text that was read. Open the page and check before you rely on it.",
  keyFacts: "Dates, amounts and conditions that matter for the whole bid. A key fact with a date shows under Key dates.",
  actions: "Everything assigned or added by hand on this bid.",
  addenda: "Changes the client sent after the first documents, grouped by number.",
  score: "The client's points by the state of each requirement. The line is the pass mark.",
  answerFiles: "Files that go into the technical envelope. They must not show any price.",
  supervision: "Managers and supervisors on site every week, on top of the direct workers in each activity.",
  chart: "Direct workers added up from the activities of each week, plus supervision. Hover a bar to read its figures.",
  hoursFromCosting: "The share of man-hours that came from costing. The rest was typed by the planner or imported.",
  internal: "Reviews, vendor deviations and risks are for your team. Their amounts never go to the client.",
  envelopeTechnical: "The client opens this first. It must be complete and must not show a price.",
  envelopeCommercial: "The price offer, made from the bill of quantities and costing. It is sent as a separate file.",
  override: "Send although blockers remain. Your reason is recorded with your name in the history.",
  filesChecked: "Open each attached file and confirm none shows a price. A new file clears the check.",
  technicalResult: "The client's answer on the technical envelope. Recording it does not change the tender stage.",
} as const;

/** The same words as PENDING_TECHNICAL in gate.ts, which is server-only; tips.test.ts holds the two together. */
export const BID_PENDING_LINE = "The technical bid needs a database update (migration 0264). Ask your administrator to apply it.";
