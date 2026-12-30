# einvoicing_ksa
status: live
plain: Saudi e-invoicing, Phase 2. An invoice gets the seller and buyer tax identity, a VAT category per line, a document type, credit and debit notes, a per-seller counter and a bilingual Arabic and English print; once a seller is connected to ZATCA, sending the invoice signs it and sends it to ZATCA directly, and the print carries ZATCA's QR code.
rules:
- A draft that is not ready cannot be sent, and the list says exactly what is missing with a link to where it is fixed.
- A seller is connected on Integration middleware, ZATCA chip, Units, with a one-time code from the Fatoora portal; the code is used once and never stored, and the unit's private key and ZATCA credentials stay sealed on the server.
- A standard (B2B) invoice is cleared by ZATCA before it reaches the buyer: if ZATCA rejects it or does not answer, the send stops and says why. A simplified (B2C) invoice is sent at once and reported within 24 hours, retried by itself, and the admins are warned 6 hours before the deadline.
- Once sent to ZATCA an invoice cannot be edited, deleted or cancelled; it is corrected by a credit or debit note. A rejected invoice is fixed and sent again as a new document.
- A buyer with a VAT number gets a Standard invoice, anyone else a Simplified one; Zero-rated, Exempt and Out-of-scope lines need ZATCA's exemption code once the seller is connected.
- The counter only ever goes up, one sequence per seller; each document carries the previous one's hash, and every call to ZATCA is in Monitor.
- Sandbox and Simulation are tests and change nothing at ZATCA; their invoices say Test and can be unlocked. Certificates are renewed with a new code; the admins are warned 30, 14 and 7 days before one expires.
- The flag is set by a platform admin; a workspace without it sees no new field, screen, API key or printed change.
