// The explanations behind the "i" of the Dashboard, Need and Group screens: two short sentences at most (160 characters).

export const VIEW_TIPS = {
  moulds: "One casting per mould per day. Moulds are the pieces divided by the casting days, rounded up.",
  needs: "What wants you first: late sides, moulds that are down, pieces past their day, and work waiting for you.",
  castings: "Pieces cast on the chosen day. The dashed line is the castings the moulds in use can take that day.",
  hollowCore: "Each line holds one thickness and one strand pattern, up to its length in metres. Projects can be mixed.",
  band: "Every casting table, moulds A and B, for each day of the week. Hover a place to see its piece, press it to open.",
  readyBy: "The day the site needs the pieces of this side. Planning compares the last casting with it.",
  setSide: "Pieces with no side are left out of the sides above. Tick the items and give them a side.",
} as const;
