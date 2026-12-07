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

// The D365 reporting home (src/components/home/D365Home.tsx). Same limit: two sentences, 160 characters (tips.test.ts holds them to it).
export const D365_TIPS = {
  picker: "Choose a project to cut every card to it. The choice stays in the address, so a reload or a shared link keeps it.",
  freshness: "When the last read from D365 finished. Nothing here is live from D365; Stale means the last read is over a day old.",
  ask: "Answers come from the BPMSquare copy of D365 and your own records, never live from D365. Every answer says how it was read.",
  kpiOpen: "Production orders whose D365 status is not a finished one, as of the last read.",
  kpiLate: "Open production orders whose delivery date has passed. Orders with no delivery date are never counted.",
  kpiReq: "Item requirement lines whose item has no finished production order yet, with or without an order in progress.",
  kpiFinished: "Finished production orders whose delivery date fell in the last 30 days. The copy keeps no finish date, so the delivery date stands in.",
  status: "Every production order by the status word D365 gives it, in the order of the production flow. Green is a finished status.",
  late: "Open orders past their delivery date, oldest first. Days late counts from the delivery date to today.",
  progress: "Per project, requirement lines with no production order, with an order still open, and finished. Lines are matched to orders by item.",
  byProject: "Open production orders per project, with the late part marked. Press a project to cut the page to it.",
  due: "Open production orders by the week of their delivery date, and requirement lines by their requested week, for the next eight weeks.",
  snapshot: "One row per D365 project: its customer, requirement lines, open and late orders, and the finished share of all its orders.",
} as const;
