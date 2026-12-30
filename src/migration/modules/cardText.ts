import type { RefusalKind } from "./refusals";

// The words of the cards (section 6.1 of docs/design/migration-2050.md). Plain English, one place. Company codes, names and item labels are passed in;
// no template names a company. Every function returns text inside the limits (cardText.test.ts holds them).

export const LIMITS = { title: 90, why: 160, label: 40, sub: 60 } as const;

/** Text cut to a limit; a question keeps its question mark. */
export function fit(s: string, max: number): string {
  const text = s.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const q = text.endsWith("?");
  return `${text.slice(0, max - (q ? 2 : 1)).trimEnd()}…${q ? "?" : ""}`;
}
const title = (s: string): string => fit(s, LIMITS.title);
const why = (s: string): string => fit(s, LIMITS.why);
export const label = (s: string): string => fit(s, LIMITS.label);
export const sub = (s: string): string => fit(s, LIMITS.sub);

export type Words = { title: string; why: string };
const W = (t: string, w: string): Words => ({ title: title(t), why: why(w) });
const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;

export const setupText = {
  sql: (): Words => W("A database update is needed (0287).", "Ask whoever runs the database to apply update 0287, then reload this page. Nothing else works before it."),
  connect: (): Words => W("Connect the new D365 first.", "Open the connection and test it. Nothing is read or written before that."),
  companies: (): Words => W("Name the new company first.", "Open the companies and add at least one. The answers are then kept for every company you add."),
  source: (): Words => W("Connect the system to copy from first.", "A copy reads the company in D365 first. Open the connection and test it."),
  read: (source: string | null, targets: string[], requests: number, minutes: number): Words =>
    W(`Read ${source ? `${source} and ` : ""}${targets.join(", ")} in D365 now?`, `About ${many(requests, "request")}, about ${many(minutes, "minute")}. Nothing is written.`),
  day: (): Words => W("On which day are the balances?", "Opening balances are read as of one day. Set it in name and day."),
};

export const rereadText = {
  card: (file: string): Words => W("The requirements document was read before these questions", `${file}: an answer is taken only where it can be quoted. Your own answers are kept.`),
  again: label("Read it again"),
  notNow: label("Not now"),
};

export const sameText = {
  all: (n: number, source: string): Words => W(`${many(n, "item")} ${n === 1 ? "is" : "are"} the same as ${source}. Copy ${n === 1 ? "it" : "them all"}?`, `I read ${source} in D365 and compared every one.`),
  one: (item: string, source: string): Words => W(`${item} is the same as ${source}. Copy it?`, "Nothing differs from the source. It is left as it is."),
  yes: (n: number): string => label(n === 1 ? "Yes, copy it" : `Yes, copy all ${n}`),
};

export const confirmText = {
  all: (n: number): Words => W(`The document answers ${many(n, "question")}. Use ${n === 1 ? "its answer" : "its answers"}?`, "Nothing from the document counts until you say so. Look inside to see each quote."),
};

export const disagreeText = {
  question: (q: string, lines: string[]): Words => W(q.endsWith("?") ? q : `${q}?`, `The sources say different things: ${lines.join("; ")}.`),
  item: (item: string, kinds: string[]): Words => W(`${item}: ${kinds.join(" and ")} have different records. Which one is right?`, "Pick the source to use. The other is left out."),
};

export const decideText = {
  asked: (q: string): Words => W(q, "Your answer is kept for every company and decides which items are loaded."),
  per: (q: string, company: string): Words => W(`${company}: ${q}`, `${company} already has this record, with empty fields. Only empty fields are ever filled.`),
};

export const gapText = {
  item: (item: string): Words => W(`${item}: nothing to bring. What now?`, "No source has records for it. Choose where they come from."),
  standard: label("Use the standard set"),
  file: label("Drop a file"),
  hand: label("I set it up in D365"),
  off: label("Not needed"),
};

export const splitText = {
  item: (item: string): Words => W(`Which ${item.toLowerCase()} go to which company?`, "Pick the field that tells them apart, or send everyone to every company."),
  all: label("Everyone to every company"),
};

export const finishedText = {
  some: (n: number, stages: string): Words => W(n === 1 ? "1 finished project. Leave it out?" : `${n} finished projects. Leave them out?`, `Stage: ${stages.slice(0, 80)}. A project with a balance stays.`),
  which: (): Words => W("Which projects are finished?", "Pick the stage that means finished. A project with a balance stays."),
};

export const fixText = {
  long: (n: number, field: string, max: number): Words => (n === 1
    ? W(`One ${field.toLowerCase()} is longer than D365 takes. Is this short version right?`, `D365 takes ${max} characters. The old value was cut at the last whole word.`)
    : W(`${n} ${field.toLowerCase()} values are longer than D365 takes. Cut them at ${max} characters?`, "Each is cut at the last whole word that fits. Look inside to see them.")),
  empty: (n: number, item: string, field: string): Words => W(`${n} ${item.toLowerCase()} have no ${field.toLowerCase()}. Give them all one value?`, `D365 needs a ${field.toLowerCase()} on every record. Choose the value they get.`),
  duplicate: (n: number, item: string): Words => W(`${n} ${item.toLowerCase()} have the same code twice. Keep the first of each?`, "D365 takes one record per code. The later ones are left out."),
  type: (n: number, field: string, type: string): Words => W(`${n} ${field.toLowerCase()} values are not a ${type}. Leave these records out?`, "D365 would refuse them. You can also fix them in the file."),
  per_company: (field: string, company: string): Words => W(`${field} must be different in ${company}. Use these?`, `The old value names the company it comes from. Each new value replaces that code with ${company}.`),
  per_company_empty: (field: string, company: string): Words => W(`${company} has no such ${field.toLowerCase()}. Leave it empty?`, `Nothing is made in ${company} for it. It can be filled in D365 later.`),
  account: (n: number, item: string, field: string): Words => W(`${n} ${item.toLowerCase()}: ${field.toLowerCase()} not in the account map. Add them to it?`, "An old account is never sent. Look inside for each line and its group."),
  ref: (n: number, item: string, ref: string): Words => W(`${n} ${item.toLowerCase()} use ${ref.toLowerCase()} that are not in the plan. Bring those too?`, `D365 refuses a record whose ${ref.toLowerCase()} does not exist yet.`),
  waits: (item: string, by: string): Words => W(`${item} wait for ${by.toLowerCase()} to be read. Read D365 now?`, `Only the records that ${by.toLowerCase()} name go. Until they are read, none goes.`),
  unmapped: (n: number, item: string): Words => W(`${n} ${item.toLowerCase()} belong to no company. Put them in every company?`, "Their value was not matched to a company. Nothing is left out unless you choose it."),
  cut: (max: number): string => label(`Cut at ${max} characters`),
  leaveEmpty: label("Leave it empty"),
  addToMap: label("Add them to the account map"),
};

export const differsText = {
  item: (company: string, n: number, item: string): Words => W(`${company} already has ${n} ${item.toLowerCase()} with other values. Keep what is there?`, "Nothing is changed in D365 unless you choose the values of the source."),
  keep: (company: string): string => label(`Keep what ${company} has`),
  use: (source: string): string => label(`Use the values of ${source}`),
};

export const sharedText = {
  all: (n: number): Words => W(`${many(n, "new code")} go${n === 1 ? "es" : ""} into lists that every company in D365 shares. Add ${n === 1 ? "it" : "them"}?`, "Every company sees them. A change to an existing shared record is never made here."),
};

export const handText = {
  list: (n: number): Words => W(`${many(n, "thing")} to set by hand in D365.`, "D365 has no list the cockpit can write for these. Tick each one when it is done."),
};

export const contextText = {
  same: (company: string): Words => W(`D365 numbers what goes to ${company} from ${company}. Go on?`, "The connection works in the company it writes to. Look inside for the user and the number sequences."),
  differs: (at: string, company: string): Words =>
    W(`The connection works in ${at}, not ${company}. Numbers could come from ${at}.`, `D365 takes a new number from the sequence of the company it works in. Ask an admin to make ${company} the user's default company, then read again.`),
  unknown: (company: string, reason: string): Words => W(`Check in D365 which company the connection works in before ${company}.`, `${reason} Look in System administration > Users, at the user of the connection.`),
  yes: label("Yes, go on"),
  again: label("Read it again"),
  accept: label("Go on anyway: I know why"),
  checked: label("I checked it in D365"),
  user: "D365 user",
  works: "Works in company",
  target: "Writes to",
  notRead: "not read",
  sequence: (what: string): string => `Number sequence: ${what}`,
  manual: (m: boolean | null): string => (m === null ? "not read" : m ? "manual numbers allowed" : "no manual numbers"),
};

export const flowText = {
  next: (done: string, next: string): Words => W(`${done} is in D365. ${next} can use the same answers.`, "Nothing is asked again. Start the next company when you are ready."),
  signoff: (open: number): Words => W("Everything is loaded and checked. Sign off?", open ? `${many(open, "thing")} set by hand ${open === 1 ? "is" : "are"} still open.` : "After sign-off the live system can be built."),
  done: (): Words => W("Everything is in D365.", "Every company is loaded and read back."),
};

export function refusalText(kind: RefusalKind, i: { label: string; n: number; company: string; source: string | null; ref: string | null; line: string }): Words {
  const stop = `Stopped at ${i.n} ${i.label.toLowerCase()}.`;
  const safe = "Everything below it is loaded and safe.";
  switch (kind) {
    case "missing_ref": return W(`${stop} Create the ${(i.ref ?? "records").toLowerCase()} they use?`, i.line ? `D365 says: ${i.line}` : `D365 refused them because the ${(i.ref ?? "other record").toLowerCase()} is missing. ${safe}`);
    case "sequence": return W(`${i.label} needs a number sequence in ${i.company}.`, `D365 says: ${i.line} ${safe}`);
    case "rights": return W(`The connection may not write ${i.label.toLowerCase()}.`, `D365 says: ${i.line} ${safe}`);
    case "closed": return W(`${i.company} does not take postings on that date.`, `D365 says: ${i.line} ${safe}`);
    case "not_writable": return W(`D365 does not let us write ${i.label.toLowerCase()}.`, "Set it by hand. I check when it is there.");
    default: return W(`D365 refused ${many(i.n, "record")} of ${i.label.toLowerCase()}.`, `D365 says: ${i.line} ${safe}`);
  }
}
