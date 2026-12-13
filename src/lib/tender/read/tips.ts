// The explanations the tender-package reader keeps behind an "i" (bpmsquarecore 6b), held to the InfoTip limit by tips.test.ts.

export const READ_TIPS = {
  reader: "Drop the client's tender package (zip, PDF, Word, Excel or photos), Arabic or English. AI proposes the tender and its BOQ for you to check.",
  lines: "The lines of the client's price schedule, in its order. Untick a line to leave it out; the source page is kept on each line.",
  language: "Arabic keeps the client's wording, which the bid answers in. The other language is kept in each line's details.",
  terms: "Bid bond, validity, penalties and the documents to submit, read from the package. They are saved in the deal's description.",
  missing: "What an estimator needs that the documents do not give. Ask the issuer or check the portal.",
  boqRead: "Reads the tender documents with AI and proposes the BOQ lines. You check them before they are saved.",
} as const;
