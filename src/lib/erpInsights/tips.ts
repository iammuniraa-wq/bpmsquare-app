// The explanations the D365 insights blocks keep behind an "i" (bpmsquarecore 6b). Two sentences, 160 characters (tips.test.ts holds them to it).

export const EI_TIPS = {
  status: "Production orders read from Finance & Operations, counted by the status F&O gives them. The data is a copy as of its last read.",
  late: "An order is late when its delivery date has passed and it is not finished. Orders with no delivery date are never counted as late.",
  progress: "Per project: items requested, how many have a production order, and how many of those are finished. Counted per order, not per piece.",
  byProject: "The projects with the most open production orders, with how many of them are late.",
  dueWeeks: "Requirements and production orders falling due in each of the next eight weeks, by their delivery date.",
  snapshot: "One row per linked project: customer, contract id, requirements, orders and the share of orders finished. It is production progress, not money.",
  asOf: "When the last read from Finance & Operations finished. Nothing on this card is live: a read runs on a schedule or from the Integration middleware page.",
  notConnected: "These figures come from the Finance & Operations read-back, which has not read anything yet. They stay blank rather than showing 0.",
  sample: "This workspace shows sample production data so you can see the blocks. It is not read from a real Finance & Operations system.",
  truncated: "The read stopped at its row limit, so these figures cover the rows kept. Narrow the linked projects or raise the limit on the Integration middleware page.",
} as const;

export type EiTipKey = keyof typeof EI_TIPS;
