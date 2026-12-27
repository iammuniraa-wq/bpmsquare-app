// My Details used to fire six requests on open whatever tab was showing, and all six again (plus /me/state) on every
// month change. Each tab now loads what it shows, once; a month change reloads the timesheet only.

export type MeDetailsTab = "profile" | "home" | "time" | "timeline" | "requests" | "calendar";

export type MeLoadSet = "timesheet" | "corrections" | "requestLists" | "holidays";

export type MeLoaded = { tsMonth: string | null; corrections: boolean; requestLists: boolean; holidays: boolean };

const NEEDS: Record<MeDetailsTab, MeLoadSet[]> = {
  profile: [],
  home: [],
  time: ["timesheet", "corrections"],
  timeline: ["timesheet", "corrections"],
  // Leave balance and rules come with the timesheet; the leave calendar marks holidays; a clarification can point
  // at a correction.
  requests: ["timesheet", "corrections", "requestLists", "holidays"],
  calendar: ["holidays"],
};

/** What still has to be fetched to show `tab` for `month`, given what is already on screen. */
export function plannedLoads(tab: MeDetailsTab, month: string, loaded: MeLoaded): MeLoadSet[] {
  return NEEDS[tab].filter((set) => {
    if (set === "timesheet") return loaded.tsMonth !== month;
    return !loaded[set];
  });
}

/** After a change (a punch, a request sent), the sets already on screen are fetched again; the rest stay lazy. */
export function refreshLoads(loaded: MeLoaded): MeLoadSet[] {
  const out: MeLoadSet[] = [];
  if (loaded.tsMonth) out.push("timesheet");
  if (loaded.corrections) out.push("corrections");
  if (loaded.requestLists) out.push("requestLists");
  if (loaded.holidays) out.push("holidays");
  return out;
}
