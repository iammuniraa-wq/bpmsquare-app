// The explanations behind the "i" on the project flow's screens. Two short sentences at most (flow.test.ts holds them to it).
export const FLOW_TIPS = {
  boq: "The lines of the awarded quote, and what their drawings cover.",
  quotedCost: "The cost the line was quoted at, from the awarded quote. Only people who may open estimates or RFQs see it.",
  quotedMargin: "Of the quoted price, on the lines that have a cost.",
  drawn: "Size per piece × pieces, from the drawings of this line.",
  approval: "Optional. Empty means nobody asked for one.",
  dealDrawings: "Drawings made while estimating. They move into the project when it is created.",
  requirements: "What production has to make and when. Pieces in the production plan take their day, table and bay from it.",
  d365: "The project in D365 that this project is. Item requirements are sent to it.",
  contractNo: "The customer's order number, as D365 keeps it on the project contract.",
  d365Create: "The customer, contract and project, then each checked drawing with its item, BOM and route. What D365 already has is left as it is.",
  production: "Read from D365: orders for the items of this project's drawings. Nothing is changed there.",
  boqLine: "The line of the sold BOQ this drawing is for. It counts the drawing on the project's BOQ.",
  newRevision: "The old revision is kept and can still be opened. The approval starts empty.",
} as const;
