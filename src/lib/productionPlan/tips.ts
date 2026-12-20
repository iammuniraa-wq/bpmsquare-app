// The explanations behind the "i" of the Production plan screens: two short sentences at most (160 characters), never printed on the screen.

export const PLAN_TIPS = {
  board: "Moulds go down the side, working days across. The thin bar in a cell is the day's load against the mould's hours.",
  toPlan: "Pieces of released drawings that are not on the board yet. A locked one waits for its drawing to be approved.",
  moulds: "The moulds of your plant. A mould takes the element types you list, or any type when the list is empty.",
  kind: "A label for people only, such as hollow-core line, tilt table or bay.",
  accepts: "Element type codes this mould takes, separated by commas. Leave it empty to take any type.",
  capacity: "Hours of casting this mould can take in one day. A hollow-core line takes several pieces a day.",
  erpId: "The D365 Table or Bay this mould is. Optional until D365 lets us read them.",
  release: "Makes one production order in D365 for each planned piece, on the day and mould you chose. Until D365 is connected for this, they wait.",
  waiting: "Released here and queued. D365 has not made the order yet, because the production order call is not connected for this workspace.",
  projectTab: "Every piece of this project: planned, released to D365, cast, or still to plan. Open the board to move them.",
  workingDays: "Which days of the week the board shows. Your choice is kept in this browser.",
} as const;
