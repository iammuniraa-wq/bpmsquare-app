// Every explanation of the screens in package L. Shown behind an "i"; never printed on the screen. Two short sentences and 160 characters at most
// (tips.test.ts holds them to it).
export const TIPS = {
  from: "The old system. We only read from it and never change it.",
  to: "The new system. Test runs go into its test system first.",
  access: "How the records reach us. The bridge and the online sign-in only read.",
  name: "Only your team sees this name.",
  cutover: "Balances and open documents are taken as of this day. You can set it later.",
  control: "Old account numbers of customers, vendors, bank and stock. Their balance arrives once, through the open items.",
  address: "The address you open Finance & Operations with, starting with https.",
  environment: "The name of the Business Central environment, for example Production.",
  directory: "The directory ID of your Microsoft Entra organisation. You find it on the app registration.",
  application: "The application ID of the app registration that may sign in to this system.",
  secret: "The client secret of the app registration. It is stored sealed and never shown again.",
  bridge: "A small program for your own server. It only calls out, and it can only read.",
  bridgeKey: "The token ties the program to this migration. It is shown once, so copy it now.",
  bridgeRun: "Run it in PowerShell on a server that can reach the old database. It asks for the token; leave the window open.",
  companyHow: "As is keeps code and name. Merge puts the records into a company that another line creates.",
  prefix: "Put in front of every customer, vendor, item, bank and order number. It keeps merged companies free of clashes.",
  numbers: "Start again: document numbers begin at 1 in the new system. Continue: they go on from the old ones.",
  currency: "Balances and open documents cannot move into a company with another currency.",
  mergeInto: "The records join this new company. A number prefix keeps them apart.",
  copyFrom: "An earlier migration lends its connection and its companies. Otherwise you connect the system next.",
  copyTake: "Set-up is accounts, groups and units. Master data is customers, vendors and items.",
  waiting: "Records that cannot move until someone decides. Each line opens the place to decide.",
  records: "Ready records passed every check. Waiting records need a decision first.",
  final: "This happens once. Journals arrive unposted, and your accountant posts them.",
  clear: "Removes the copied records, the values, the secrets and the bridge token. Runs and totals stay as proof.",
} as const;

export type TipId = keyof typeof TIPS;
