import type { ScreenOverlay } from "./types";

// The technical bid on a tender deal. Applies only to a workspace with the technical_bid module (requiresFeature): without it the deal
// screen is exactly the generated one. Which tabs a tender shows depends on its kind of bid, so a step says what the tab needs.
export const TECHNICAL_BID: ScreenOverlay = {
  id: "opportunity.detail",
  requiresFeature: "technical_bid",
  tabs: [
    { id: "overview", label: "Overview", what: "The kind of bid, what needs attention, key dates and who holds what." },
    { id: "breakdown", label: "Bid breakdown", what: "Complex bids: client documents, AI reading, suggestions and team actions." },
    { id: "technical", label: "Technical bid", what: "Requirements; a complex bid also has Schedule and Internal review." },
    { id: "bid", label: "Submission", what: "The envelopes, what blocks sending, and sending the bid." },
  ],
  controls: [
    { id: "tender.bid.kind_change", label: "Change the kind of bid", does: "Switches between technical, commercial or both, and simple or complex.", tab: "overview", needs: "edit" },
    { id: "tender.bid.add_requirement", label: "Add requirement", does: "Adds something the client asks you to show.", tab: "technical", needs: "edit" },
    { id: "tender.bid.requirement_open", label: "A requirement", does: "Opens it: owner, due date, status, answer note and files.", tab: "technical" },
    { id: "tender.bid.mark_ready", label: "Mark ready", does: "Marks the open requirement as ready.", within: "tender.bid.requirement_open", tab: "technical", needs: "edit" },
    { id: "tender.bid.requirement_save", label: "Save", does: "Saves the requirement.", within: "tender.bid.requirement_open", tab: "technical", needs: "edit" },
    { id: "tender.bid.requirement_delete", label: "Delete", does: "Removes the requirement, after a confirmation.", within: "tender.bid.requirement_open", tab: "technical", needs: "edit" },
    { id: "tender.bid.upload", label: "Upload documents", does: "Adds the client's documents, in the Documents section.", tab: "breakdown", needs: "edit" },
    { id: "tender.bid.allow_ai", label: "Allow AI reading", does: "Lets the AI read this tender's documents. Deal owner or admin only.", tab: "breakdown" },
    { id: "tender.bid.read_all", label: "Read all unread", does: "Reads the unread documents and suggests lines. Needs AI reading allowed.", tab: "breakdown", needs: "edit" },
    { id: "tender.bid.suggestions", label: "Suggestions", does: "Lines found in the documents, waiting for a person to decide.", tab: "breakdown" },
    { id: "tender.bid.assign", label: "Assign", does: "Gives the ticked suggestions to their owners and tells them.", tab: "breakdown", needs: "edit" },
    { id: "tender.bid.add_action", label: "Add action", does: "Adds a task for the team, in the All actions section.", tab: "breakdown", needs: "edit" },
    { id: "tender.bid.files_checked", label: "I checked the files: no prices", does: "Confirms no price is in the technical envelope.", tab: "bid", needs: "edit" },
    { id: "tender.bid.override", label: "Send anyway", does: "Records why the bid is sent despite a blocker. Deal owner or admin only.", tab: "bid", needs: "edit" },
    { id: "tender.bid.add_activity", label: "Add activity", does: "Adds a schedule row, in the Schedule view of a complex bid.", tab: "technical", needs: "edit" },
  ],
  tasks: [
    {
      id: "add_requirement", label: "Add a requirement",
      steps: [{ control: "tender.bid.add_requirement", text: "Press Add requirement on the Technical bid tab." }, { control: "tender.bid.requirement_save", text: "Fill it in and press Save." }],
    },
    {
      id: "mark_ready", label: "Mark a requirement ready",
      steps: [{ control: "tender.bid.requirement_open", text: "Open the requirement." }, { control: "tender.bid.mark_ready", text: "Press Mark ready." }],
    },
    {
      id: "assign_suggestions", label: "Give suggestions to the team",
      steps: [{ control: "tender.bid.suggestions", text: "In Suggestions, tick the lines and check each owner." }, { control: "tender.bid.assign", text: "Press Assign." }],
    },
    {
      id: "read_documents", label: "Have the documents read",
      steps: [
        { control: "tender.bid.upload", text: "Upload the client's documents." },
        { control: "tender.bid.allow_ai", text: "The deal owner or an admin presses Allow AI reading." },
        { control: "tender.bid.read_all", text: "Press Read all unread." },
      ],
    },
    {
      id: "ready_to_send", label: "Clear what blocks sending",
      steps: [
        { text: "On the Submission tab, work through each blocker listed." },
        { control: "tender.bid.files_checked", text: "Check the attached files and confirm there are no prices." },
        { control: "tender.bid.override", text: "Only if it must go as it is: Send anyway, with the reason." },
      ],
    },
    {
      id: "delete_requirement", label: "Delete a requirement",
      steps: [{ control: "tender.bid.requirement_open", text: "Open the requirement." }, { control: "tender.bid.requirement_delete", text: "Press Delete and confirm." }],
    },
  ],
};
