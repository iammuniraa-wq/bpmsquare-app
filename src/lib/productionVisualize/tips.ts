// The explanations the Visualize production orders screens keep behind an "i" (bpmsquarecore 6b). Two sentences, 160 characters.

export const PV_TIPS = {
  stages: "Orders counted by the stage Finance & Operations gives them. Press a stage to show only those orders.",
  late: "An order is late when its delivery date has passed and it is not finished. Orders with no delivery date are never counted as late.",
  floor: "Each slab is a machine in Finance & Operations. An order lies on its table in the production plan, else on the bed of its first open route job.",
  plan: "The table, bay and day this piece has in the production plan. When several are shown, D365 has more than one order for the item.",
  noBeds: "Beds appear once the resources and route jobs are read. Until then open orders wait on an Unassigned bed; the full list is under Orders.",
  bomNotLinked: "The BOM is the item's active version in Finance & Operations. No BOM has been read for this item yet.",
  asOf: "A copy of Finance & Operations as of its last read. Nothing here is live and nothing is written back.",
  progress: "Seven stages from Created to Ended. The filled part is the stage the order has reached.",
  route: "The operations of the production route and the resource each one runs on, read from Finance & Operations.",
  bom: "The active BOM of the item, read from the master BOM in Finance & Operations. It is the item BOM, not a BOM kept on the order.",
  cost: "Estimated cost is held by finance and is not read yet. It will appear here once a finance read is allowed.",
  notRead: "This part is read from Finance & Operations on the Integration middleware page. It has not been read yet.",
} as const;
