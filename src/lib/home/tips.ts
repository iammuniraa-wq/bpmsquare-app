// The explanations the drawing-to-site home keeps behind an "i" (bpmsquarecore 6b). Two sentences, 160 characters (tips.test.ts holds them to it).

export const HOME_TIPS = {
  line: "From the first enquiry to site. The first four steps are in BPMSquare, the item requirement, production order and finished steps are read from D365.",
  flowBpm: "Counted in BPMSquare. Every figure here opens its list.",
  flowD365: "Read from the D365 copy as of its last read. These figures have no link; use Ask about this.",
  requirement: "Item requirement lines read so far from D365. Until every project has been read, the figure is the count so far, not the total.",
  status: "Production orders by the status D365 gives them, as of the last read. Table and Bay are not read yet.",
  eng: "Drawings that need a person in engineering. Each row opens the drawings that match.",
  late: "A production order is late when its delivery date has passed and it is not finished. Orders with no delivery date are never counted.",
  due: "Open production orders by the week of their delivery date, next four weeks.",
  projects: "Press a project to filter the whole page to it. The arrow opens the project record.",
  filter: "The page shows one project while a project is chosen. The choice stays in the address, so a reload or a shared link keeps it.",
  ask: "Answers come from the BPMSquare copy of D365 and your own records, never live from D365. Every answer says how it was read.",
  beforeAward: "Work before the contract: enquiries waiting in the inbox, open tenders and customer purchase orders recorded in the last 30 days.",
  freshness: "When the last read from D365 finished. Nothing on this page is live from D365.",
} as const;

export type HomeTipKey = keyof typeof HOME_TIPS;
