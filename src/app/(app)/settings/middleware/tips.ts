// The explanations the Integration middleware page keeps behind an "i"
// (bpmsquarecore 6b, docs/design/ux-simplification.md). One place, so a test
// holds every text to the InfoTip limit (two sentences, 160 characters). The
// screen never prints these as running text.

export const MIDDLEWARE_TIPS = {
  page: "Everything about syncing with your ERP is here. Pick a connector, then work through the tabs from left to right.",
  switcher: "One chip per connector; the dot shows its state. Click the open one to see or change the connection.",
  setup: "Five checks from connected to your first real quote. The line opens the next one.",

  // The connection (behind the connector chip)
  product: "Which ERP product you run. It decides what an awarded quote becomes there.",
  loginType: "How BPMSquare proves who it is. An app registration with a client secret is the usual choice.",
  directory: "The directory (tenant) ID of the Microsoft account that owns the app registration.",
  clientId: "The application (client) ID of the app registration that signs in for BPMSquare.",
  secret: "Paste it once. After saving it shows as Stored and cannot be read back; leave it blank to keep it.",
  secretExpiry: "The day the secret stops working. BPMSquare warns you 30 days before.",
  company: "The company or legal entity inside the ERP that records are written to.",
  certificate: "The certificate and its private key. The key never leaves the server and is not shown again.",

  // SAP S/4HANA connection
  sapLogin: "A Communication user signs in to your SAP system. The API key login reads sample data from the SAP Business Accelerator Hub.",
  sapHost: "The API host of your SAP system, such as my426318-api.s4hana.cloud.sap. No https:// and no path.",
  sapUser: "The Communication User of a Communication Arrangement. The arrangement needs scenario SAP_COM_0008, and SAP_COM_0009 for products.",
  sapPassword: "Paste it once. After saving it shows as Stored and cannot be read back; leave it blank to keep it.",
  sapApiKey: "In the SAP Business Accelerator Hub open an API and choose Show API Key. It is stored sealed and cannot be read back.",

  // Links
  links: "Each row links a BPMSquare object with one in your ERP. A quote goes to the ERP when it is awarded; a rejected quote never leaves.",
  linksSap: "Each row brings records from SAP into BPMSquare. Sales Orders can also be checked with SAP and sent to it, from the order.",
  createAs: "What the quote becomes in your ERP. A choice that is greyed out is not ready for your ERP yet.",
  whichWebhook: "The webhook from Settings > Webhooks that receives the quote when it is awarded. It is sent once, like any other link.",
  include: "What travels with the quote. A greyed item cannot be sent to the chosen target.",
  fallbackPriceList: "A quote uses the customer's own price list in Dynamics. This one is used only when the customer has none.",
  tryIt: "Preview shows what would be sent without sending anything. Send a quote now is safe to repeat; a quote never lands twice.",

  // Mapping
  mapping: "Left is the BPMSquare field, right is the field it fills in the target. Works without any change; edit only if your system is customised.",
  mappingFields: "Each line sends one BPMSquare field to one field of the target. Lines the target has no use for stay as Not sent.",
  valueMapping: "Lists turn BPMSquare values into the codes your system uses, such as Mtr into M. One list serves every document of this connection.",
  convert: "Changes a value on its way: a code from a list, a date format, a join of fields or a fixed value. Leave it empty to send the value as it is.",
  fetchFields: "Reads the target's field list from its own description, a pasted sample or a list you type. Fields that are new or gone are flagged, never dropped.",
  propose: "Matches fields by name and type and fills only the empty lines. Nothing is saved until you press Save.",
  proposeAi: "Suggests matches for lines still empty, from field names and types only; no record data is sent. You accept each suggestion yourself.",
  orgSalesArea: "One row per coverage or order type; the order type's row wins. With no row, the order cannot be sent to SAP.",
  orgCompany: "One row per coverage or order type; its company is recorded on the order, and the order type's row wins. With no row, nothing changes.",
  listInbound: "When a code comes back from your system, this row gives the BPMSquare value. Exactly one row per code answers.",
  listDefault: "The BPMSquare value used when an unknown code comes back. Empty keeps the code as it arrived and counts it.",
  ifEmpty: "Sent when the BPMSquare field is empty. Leave it blank to send nothing.",
  tryMapping: "Shows the exact body the saved mapping would send for a sample quote. Nothing is sent and nothing is recorded.",
  sendHeaders: "Sends this webhook's own headers, such as an API key, when reading the description. They are not kept in the mapping.",
  manualFields: "One field per line: its name, then its type, such as city text. Add * after the type if the target requires it.",

  // Monitor
  monitor: "Every message in and out, newest first. Tick lines to restart them; open a line for its details.",
  restart: "Sends the ticked lines again. It is safe to repeat; nothing lands twice in the ERP.",
  rowDetails: "Error text and, for admins, more about the line. Each look is written to the change history.",
  capture: "Keeps the request and the answer of inbound pulls and API calls for 2 days, with personal data and tokens removed. Off unless you switch it on.",

  // Resync
  loading: "A large first load is read in parts. It carries on by itself, even if you close this page, and the buttons are back when it is done.",
  resync: "Moves data from the ERP into BPMSquare on demand. Messages and failures are in the Monitor.",
  schedule: "How often BPMSquare reads this from the ERP by itself. Daily runs at 02:00 UTC.",
  scope: "Narrows what every run reads: Sync now, the schedule and Full resync. Records that later fall outside it stay as they are; nothing is deleted.",
  scopeAttribute: "A field of the record in your ERP, such as its class, territory or country. The common ones come first.",
  scopeValues: "A record matches a row when its value is any of the values picked. It must match every row.",
  scopeCustomer: "For a contact, the field belongs to its customer. A contact without that customer value is left out.",
  scopeSap: "Narrows what every run reads. For SAP it filters the record itself (category, grouping, industry); sales area and country are not offered yet.",
  getRecords: "Reads only the records you list, by their ERP id or number. The scope does not apply, and Sync now is not affected.",
  recordIds: "Up to 100 ids or numbers, separated by commas, spaces or new lines. For Products, type project: and a project number to get all its items.",
  sendRecord: "Pick a record and send it now. A Standard Quote follows its awarded or rejected rule.",
  itemPush: "Creates this project's items and bills of materials in the ERP, once. Check shows what would be created without sending anything.",
} as const;

export type TipKey = keyof typeof MIDDLEWARE_TIPS;

/** The environment address hint depends on the product, so it is built here and held to the same limit. */
export function environmentTip(product: string, authMode: string): string {
  if (product === "bc") return authMode === "basic" ? "The API base address of your on-premises server." : "The name of the environment in Business Central, such as Production.";
  if (product === "fo") return "The web address of your environment, such as https://contoso.operations.dynamics.com.";
  return "The web address of your environment, such as https://contoso.crm4.dynamics.com.";
}

export function secretExpiryTip(daysLeft: number | null): string {
  if (daysLeft === null) return MIDDLEWARE_TIPS.secretExpiry;
  return daysLeft < 0 ? "The secret has stopped working. Make a new one in Microsoft Entra and paste it here." : `The secret stops working in ${daysLeft} day${daysLeft === 1 ? "" : "s"}. Make a new one in Microsoft Entra before then.`;
}
