// The explanations of the ZATCA screens, kept behind an "i" (bpmsquarecore 6b). Each holds to the InfoTip limit,
// checked by tipTextProblems in tips.test.ts.

export const ZATCA_TIPS = {
  page: "Invoices go to ZATCA from here: clearance for standard invoices before the buyer gets them, reporting for simplified ones within 24 hours.",
  seller: "The company entity that issues the invoices. Its VAT number, Arabic name and address come from Settings, Company, Entities.",
  environment: "Sandbox and Simulation are for testing and change nothing at ZATCA. Production is real: every invoice sent there counts.",
  documents: "Standard is for business buyers (B2B) and is cleared first. Simplified is for consumers (B2C) and is reported afterwards.",
  otp: "Six digits from the Fatoora portal (Onboard new solution unit). Valid for one hour and used once; it is never stored.",
  renew: "A new key and certificate, approved with a fresh one-time code. Invoices keep going out with the old one until it is done.",
  disconnect: "Stops sending this seller's invoices. Revoke the certificate itself in the Fatoora portal.",
  release: "Unlocks invoices that went to a test environment, so they can be edited and sent for real. Production invoices never unlock.",
  queue: "Invoices waiting for ZATCA, rejected by it, or stopped after too many tries. Waiting ones are retried by themselves.",
  status: "Where this invoice stands with ZATCA. A cleared or reported invoice is corrected only by a credit or debit note.",
} as const;
