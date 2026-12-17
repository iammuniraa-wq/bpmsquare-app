import type {
  AccessMode, CompanyMode, ListId, NextAction, ObjectId, ProjectStage, RunKind, RunStatus, Step, SystemRole, SystemStatus,
} from "../contract";

// Where a project stands, what to do next, and whether it can be signed off. Plain input, so the API package fills it from rows without the engine knowing the store.

export type ProgressInput = {
  stage: ProjectStage;
  access: AccessMode;
  systems: readonly { role: SystemRole; status: SystemStatus }[];
  /** Bridge projects: has the program on the client's server called in. */
  bridge_connected?: boolean;
  companies: readonly { mode: CompanyMode }[];
  objects: readonly { id: ObjectId; label?: string; included: boolean; total: number; ready: number; waiting: number; loaded: number; failed: number }[];
  /** Any order. */
  runs: readonly { no: number; kind: RunKind; status: RunStatus; loaded?: number; failed?: number }[];
  /** The totals lines of the last test run; null when none were read yet. */
  totals: readonly { match: boolean; by_hand?: boolean }[] | null;
  /** Fields, values, companies, included objects or the rows themselves changed after the last test run started. */
  changed_since_run: boolean;
  /** What is being worked on now (reading, checking, a run); null when idle. */
  activity?: string | null;
  /** The biggest group of waiting records, when the caller knows it; decides which tab "Fix now" opens. */
  waiting_first?: { object: ObjectId; list: ListId | null } | null;
};

const count = (n: number, one: string, many: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function facts(p: ProgressInput) {
  const included = p.objects.filter((o) => o.included);
  const total = included.reduce((s, o) => s + o.total, 0);
  const waiting = included.reduce((s, o) => s + o.waiting, 0);
  const tests = p.runs.filter((r) => r.kind === "test").sort((a, b) => b.no - a.no);
  const last = tests[0] ?? null;
  const running = p.runs.some((r) => r.status === "running");
  const status = (role: SystemRole): SystemStatus | null => p.systems.find((s) => s.role === role)?.status ?? null;
  const tested = !!last && last.status === "done" && !p.changed_since_run;
  const mismatches = p.totals ? p.totals.filter((t) => !t.match && !t.by_hand).length : 0;
  const unticked = p.totals ? p.totals.filter((t) => !t.match && t.by_hand).length : 0;
  const agree = tested && !!p.totals && p.totals.length > 0 && mismatches === 0 && unticked === 0;
  const moving = p.companies.filter((c) => c.mode !== "skip").length;
  return { included, total, waiting, last, running, status, tested, mismatches, unticked, agree, moving };
}

/** Why the project cannot be signed off yet, most important first. Empty: it can. */
export function signBlockers(p: ProgressInput): string[] {
  const f = facts(p);
  if (p.stage === "cleared") return ["The copied data was removed"];
  if (p.stage === "live") return ["The final load is done"];
  if (p.stage === "signed_off") return ["Already signed off"];
  const why: string[] = [];
  if (f.running) why.push("A run is still going");
  if (!f.last) why.push("There is no test run yet");
  else if (f.last.status === "gaps") why.push(typeof f.last.failed === "number" && f.last.failed > 0 ? `The last test run left ${count(f.last.failed, "record", "records")} not loaded` : "The last test run did not load every record");
  else if (f.last.status === "failed") why.push("The last test run failed");
  else if (f.last.status === "stopped") why.push("The last test run was stopped");
  if (f.waiting > 0) why.push(`${count(f.waiting, "record is", "records are")} waiting`);
  if (f.last && p.changed_since_run) why.push("Something changed after the last test run. Run the test again");
  if (f.last && f.last.status === "done") {
    if (!p.totals || p.totals.length === 0) why.push("The totals were not read yet");
    else if (f.mismatches > 0) why.push(`${count(f.mismatches, "total does", "totals do")} not match`);
    else if (f.unticked > 0) why.push(`${count(f.unticked, "total", "totals")} to check by hand`);
  }
  return why;
}

export function canSign(p: ProgressInput): { ok: boolean; why_not: string | null; reasons: string[] } {
  const reasons = signBlockers(p);
  return { ok: reasons.length === 0, why_not: reasons[0] ?? null, reasons };
}

/** The final load needs a sign-off and a live system that passed its test. */
export function canFinal(p: ProgressInput): { ok: boolean; why_not: string | null } {
  const f = facts(p);
  const why = p.stage === "live" ? "The final load is done"
    : p.stage === "cleared" ? "The copied data was removed"
    : p.stage !== "signed_off" ? "Sign off a test run first"
    : f.running ? "A run is still going"
    : f.status("target_live") !== "ok" ? "Connect the live system and test the connection"
    : null;
  return { ok: why === null, why_not: why };
}

export function steps(p: ProgressInput): Step[] {
  const f = facts(p);
  const signed = p.stage === "signed_off" || p.stage === "live";
  const done: Record<Step["id"], boolean> = {
    read: f.total > 0,
    change: f.total > 0 && f.waiting === 0 && f.moving > 0,
    test: signed || f.tested,
    totals: signed || f.agree,
    live: p.stage === "live",
  };
  const labels: [Step["id"], string][] = [["read", "Read"], ["change", "Change"], ["test", "Test run"], ["totals", "Totals"], ["live", "Final load"]];
  // A step counts as done only when every step before it is: a change after the test run takes the later steps back.
  let open = false;
  return labels.map(([id, label]): Step => {
    if (!open && done[id]) return { id, label, state: "done" };
    const state: Step["state"] = open || p.stage === "cleared" ? "todo" : "current";
    open = true;
    return { id, label, state };
  });
}

const act = (title: string, text: string, button: string | null, action: string): NextAction => ({ title, text, button, action });

export function nextAction(p: ProgressInput): NextAction {
  const f = facts(p);
  if (p.stage === "cleared") return act("Data removed", "The copied data is gone. Runs and totals stay as proof.", null, "none");
  if (p.stage === "live") return act("Finished", "The new system is live with matched totals.", null, "none");
  if (p.activity) return act("Working", p.activity, null, "none");
  if (f.running) return act("A run is going", "Records are being loaded into the new system.", "Open runs", "tab:runs");

  if (p.stage === "signed_off") {
    if (f.status("target_live") !== "ok") return act("Connect the live system", "The final load goes into your live system.", "Connect", "connect:target_live");
    if (p.runs.some((r) => r.kind === "final" && r.status === "gaps")) return act("Load what is missing", "The final load left some records out. Only those are sent now.", "Start final load", "final");
    return act("Start the final load", "Signed off. The final load happens once.", "Start final load", "final");
  }

  if (f.total === 0) {
    if (p.access === "online" && f.status("source") !== "ok") return act("Connect the old system", "Records are read straight from it.", "Connect", "connect:source");
    if (p.access === "bridge" && !p.bridge_connected) return act("Connect the old system", "A small program on your server reads the records.", "Set up", "bridge");
    if (p.access === "files") return act("Upload your files", "One Excel or CSV file per kind of record.", "Upload", "upload");
    return act("Read the old system", "Nothing is changed in the old system.", "Read now", "read");
  }
  if (f.moving === 0) return act("Choose the companies to move", "Every company is set to skip.", "Open companies", "tab:companies");
  if (f.waiting > 0) {
    const first = p.waiting_first ?? null;
    const worst = [...f.included].sort((a, b) => b.waiting - a.waiting)[0];
    const object = first?.object ?? worst.id;
    const tab = first ? (first.list ? "values" : "records") : "records";
    return act(`${count(f.waiting, "record is", "records are")} waiting`, first?.list ? "Give the old values a new value." : "See what is wrong and fix it.", "Fix now", `object:${object}:${tab}`);
  }
  if (f.status("target_test") !== "ok") return act("Connect the test system", "Test runs load into a test copy of the new system first.", "Connect", "connect:target_test");
  if (!f.last) return act("Start a test run", "All records are ready.", "Start test run", "run");
  if (p.changed_since_run) return act("Run the test again", "Something changed after the last test run.", "Start test run", "run");
  if (f.last.status !== "done") {
    const left = typeof f.last.failed === "number" && f.last.failed > 0 ? `${count(f.last.failed, "record was", "records were")} not loaded.` : "Not every record was loaded.";
    return act("See what was not loaded", left, "Open runs", "tab:runs");
  }
  if (!p.totals || p.totals.length === 0) return act("Read the totals", "The new system has not been read back yet.", "Open totals", "tab:totals");
  if (f.mismatches > 0) return act(`${count(f.mismatches, "total does", "totals do")} not match`, "Compare old and new line by line.", "Open totals", "tab:totals");
  if (f.unticked > 0) return act(`${count(f.unticked, "total", "totals")} to check by hand`, "The new system cannot give it back.", "Open totals", "tab:totals");
  return act("Check the totals and sign off", "Old and new match.", "Open totals", "tab:totals");
}
