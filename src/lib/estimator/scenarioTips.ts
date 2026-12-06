// The explanations behind the "i" on the Scenarios tab and the headline strip. Held to the shared limit (two sentences, 160 characters) by test.

export const SCENARIO_TIPS = {
  tab: "Compares this estimate with other ways of doing it, side by side. Nothing here is saved until you press Use and then Save changes.",
  lever: "Pick the one thing to change. Everything else stays as on the Estimate tab.",
  values: "The values to compare, separated by commas. The estimate as it is always comes first.",
  metric: "Price is what the customer is quoted before VAT. Expected profit is the profit times the win chance below.",
  win: "An illustration from two numbers you set from your own bids. It is not a forecast.",
  winMid: "The price that wins about half the time, as percent above the cost of the estimate as it is.",
  winSpread: "How fast the chance falls as the price rises. A small number means a sharp edge.",
  use: "Puts these values on the Estimate tab, where you save them. A change to a price is not carried over.",
  headline: "The price, what it works out to per m2 and m3, the margin, and the one cost line that weighs most.",
  priceSource: "The line under each item says where its price comes from: a supplier award, a template rate, the catalogue or your own edit.",
} as const;
