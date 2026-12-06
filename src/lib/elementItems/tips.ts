// The explanations the Items tab keeps behind an "i" (bpmsquarecore 6b). One place, so tips.test.ts holds every text to the InfoTip limit:
// two sentences, 160 characters. The screen never prints these as running text.

export const ITEM_TIPS = {
  tab: "Turns the released drawing elements of this project into finished items with a bill of materials. Nothing is written until you press the button.",
  create: "Adds an item for each element number and its components. Pressing it again changes only what differs and never adds a second item.",
  rules: "The quantities per m3 and the schedule columns that give each component. Change them here and the next preview uses them.",
  elements: "Released drawing elements under this project or its tender. One element number is one item.",
  toCreate: "Element numbers that have no item yet.",
  toUpdate: "The item exists but its group, components, quantities or route differ from the rules.",
  locked: "Already linked to the ERP. The ERP owns them, so they are shown and not changed from here.",
  bomLines: "Component lines that will exist across all items: only components already in BPMSquare, found by item number.",
  needsCode: "The client has not given an item number for this component, so it is not written. Add its number in the rules when you have it.",
  notInBpm: "No product with this item number exists yet. Bring in the raw materials from the ERP first, then preview again.",
  confidence: "Medium means the item was a likely match from the client's list and should be confirmed by them.",
  route: "A proposed route per element type: hours per piece for each operation. It is kept with the item for the ERP route step and is not sent from here.",
  basis: "What a quantity is multiplied by: m3 of concrete, area, length, weight, one piece, or a number the element's schedule carries.",
  scheduleColumn: "The column header in the element schedule, for example a rebar weight in kg. The rate turns it into the component's unit.",
  itemGroup: "The ERP item group written on every finished item. Ask the client which group precast items belong to.",
  typePattern: "A pattern that finds the element type inside the element number, with one group. Leave empty when the schedule has a type column.",
  restore: "Throws away this workspace's edits and goes back to the starting set.",
} as const;
