// The words the Rich tender screens use where they differ from the shared ones (plan 5.5). The shared files keep their strings, so a
// workspace that is not on Rich reads exactly what it always did. Stored values never change: only these labels.

export const RICH_TENDER_COPY = {
  back: "Tenders",
  bidPlan: "Bid plan",
  details: "Details",
  files: "Files",
  agreed: "Agreed",
  withdrawn: "Withdrawn",
  emails: "Emails",
  activity: "Activity",
  related: "Related",
  logActivity: "Log a call, visit or note",
  callsHeading: "Calls, visits and notes",
  recordOutcome: "Record the outcome",
  closeTitle: "Record the outcome",
  saveOutcome: "Save outcome",
  saveOutcomeProject: "Save outcome and create contract project",
  changeStage: "Change stage…",
  deleteTitle: "Delete this tender?",
  deleteBody: "Linked quotes stay; only the tender goes.",
  sendForApproval: "Send for approval",
  sentForApproval: "Sent for approval",
  priceMissing: "Price missing lines",
  markup: "Markup %",
  outOfDate: "Out of date",
  filesForClient: "Files for the client",
  markAsSent: "Mark as sent",
  bidGuarantee: "Bid guarantee",
  tenderSection: "Tender",
  dealSection: "Deal",
  datesSection: "Dates",
  roomTitle: "Room",
} as const;

/** The outcome buttons of the close dialog: the stored value stays, the label is what a tender calls it. */
export const RICH_OUTCOME_LABEL: Record<"won" | "lost" | "dropped", string> = { won: "Won", lost: "Lost", dropped: "Withdrawn" };

/** The room's four sub-tabs in Rich (ids unchanged). */
export const RICH_ROOM_TAB_LABEL: Record<string, string> = { discussion: "Discussion", team: "Team", decisions: "Agreed", documents: "Files" };
