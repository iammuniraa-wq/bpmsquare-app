import type { AccessMode, CompanyMap, CopyTarget, FieldRule, ObjectId, ProjectListItem, ProjectRow, SourceType, SystemRole, SystemRow, TargetType } from "../contract";
import { SOURCE_INFO, SOURCE_TYPES, TARGET_TYPES } from "../contract";
import { OBJECTS } from "../model/objects";
import { cleanTargets, targetProblem } from "../modules/copy";
import { defaultFields } from "../engine/check";
import type { ApiDeps } from "./deps";
import { ApiError, bool, isoDate, list, obj, oneOf, readJson, str } from "./http";
import { assertAnswered, assertOpen, changed, projectOf, runningRun, removeStoredFiles } from "./guard";
import { planRead } from "../runner/plan";
import { projectView } from "./view";

const MAX_NAME = 100;
const GROUPS = ["setup", "master", "balances"] as const;

/** Fields of a new project: the old system's own columns where a pack knows them, else nothing is taken over until a file is uploaded. */
export function startingFields(deps: ApiDeps, source: SourceType, object: ObjectId): FieldRule[] {
  const def = OBJECTS.find((o) => o.id === object);
  if (!def) return [];
  const pack = deps.runner.bridgePacks[source] ?? deps.runner.onlinePacks[source];
  const cols = pack ? pack.columns(object) : {};
  const columns: Record<string, string | null> = {};
  for (const f of def.fields) columns[f.id] = cols[f.id] ?? null;
  return defaultFields(object, columns);
}

async function seedObjects(deps: ApiDeps, p: ProjectRow, include: (id: ObjectId, group: string, optional: boolean) => boolean): Promise<void> {
  const adapter = deps.runner.targets[p.target_type];
  for (const o of OBJECTS) {
    await deps.store.saveObject(p.id, o.id, { included: adapter.supports(o.id) && include(o.id, o.group, !!o.optional), fields: startingFields(deps, p.source_type, o.id) });
  }
}

export async function listProjects(deps: ApiDeps): Promise<ProjectListItem[]> {
  const projects = await deps.store.projects();
  const out = await Promise.all(projects.map(async (p) => {
    const objects = await deps.store.objects(p.id);
    return {
      id: p.id, ref: p.ref, name: p.name, kind: p.kind, source_type: p.source_type, target_type: p.target_type, stage: p.stage, created_at: p.created_at,
      total: objects.filter((o) => o.included).reduce((a, o) => a + o.total, 0), ready: objects.filter((o) => o.included).reduce((a, o) => a + o.ready, 0),
    };
  }));
  return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

type CopyBody = { from_project: string | null; old_code: string; new_code: string; new_name: string; currency: string; objects: (typeof GROUPS)[number][]; restart_numbers: boolean; targets: CopyTarget[] | null };

function copyBody(v: unknown): CopyBody {
  const c = obj(v, "copy");
  const groups = list(c.objects, "What to take", 3).map((g) => oneOf(g, "What to take", GROUPS));
  if (!groups.length) throw new ApiError(422, "Choose what to take");
  const from = c.from_project === undefined || c.from_project === null || c.from_project === "" ? null : str(c.from_project, "From migration", { max: 64 });
  // One company or several. With "targets" the first one is also the plain new_code / new_name / currency, so an older client keeps working.
  const many = c.targets === undefined || c.targets === null ? null : list(c.targets, "New companies", 6).map((t) => {
    const o = obj(t, "New company");
    return { code: str(o.code, "New company code", { max: 30, required: true }), name: str(o.name, "New company name", { max: 100, required: true }), currency: str(o.currency, "Currency", { max: 10, required: true }) };
  });
  const targets = many ? cleanTargets(many) : null;
  const first = targets?.[0];
  return {
    from_project: from,
    old_code: str(c.old_code, "Copy from company", { max: 30, required: true }),
    new_code: first ? first.code : str(c.new_code, "New company code", { max: 30, required: true }),
    new_name: first ? first.name : str(c.new_name, "New company name", { max: 100, required: true }),
    currency: first ? first.currency : str(c.currency, "Currency", { max: 10, required: true }),
    targets,
    objects: groups,
    restart_numbers: c.restart_numbers === undefined ? true : bool(c.restart_numbers, "Restart numbers"),
  };
}

export async function createProject(deps: ApiDeps, request: Request): Promise<Response> {
  const b = await readJson(request);
  const name = str(b.name, "Name", { max: MAX_NAME, required: true });
  const kind = oneOf(b.kind, "Kind", ["full", "copy"] as const);
  const source = oneOf(b.source_type, "Old system", SOURCE_TYPES);
  const target = oneOf(b.target_type, "New system", TARGET_TYPES) as TargetType;
  const access = oneOf(b.access, "Way of reading", ["bridge", "online", "files"] as const) as AccessMode;
  if (!SOURCE_INFO[source].access.includes(access)) throw new ApiError(422, `${SOURCE_INFO[source].label} cannot be read by ${access}`);
  const cutover = isoDate(b.cutover, "Cut-over date");
  const copy = kind === "copy" ? copyBody(b.copy) : null;
  // How the new company starts. Missing = what the kind implies (startOf), so an older client keeps working.
  const start = b.start === undefined || b.start === null || b.start === "" ? null : oneOf(b.start, "How it starts", ["copy", "fresh", "move"] as const);
  if (start && (kind === "copy") !== (start === "copy")) throw new ApiError(422, kind === "copy" ? "A company copy starts as a copy" : "Only a company copy starts as a copy");
  if (copy?.targets) {
    const problem = targetProblem(copy.targets, target, copy.old_code);
    if (problem) throw new ApiError(422, problem);
  }
  if (kind === "copy") {
    if (source !== target) throw new ApiError(422, "A company copy goes from Finance & Operations to Finance & Operations, or from Business Central to Business Central");
    if (access !== "online") throw new ApiError(422, "A company copy reads the company straight from the system");
  }
  let from: { project: ProjectRow; systems: SystemRow[] } | null = null;
  if (copy?.from_project) {
    const fp = await projectOf(deps.store, copy.from_project);
    if (fp.target_type !== target) throw new ApiError(422, "That migration uses another new system");
    from = { project: fp, systems: await deps.store.systems(fp.id) };
  }

  const p = await deps.store.createProject({ name, kind, source_type: source, target_type: target, access, cutover, options: { ...(copy ? { copy_company: copy.old_code, ...(copy.targets ? { copy_targets: copy.targets } : {}) } : {}), ...(start ? { start } : {}) }, created_by: deps.userId });
  if (copy) {
    const wanted = new Set<string>(copy.objects);
    await seedObjects(deps, p, (_id, group, optional) => wanted.has(group) && !optional);
    const map: CompanyMap = {
      old_code: copy.old_code, old_name: copy.old_code, old_currency: null,
      mode: copy.new_code === copy.old_code ? "as_is" : "change",
      new_code: copy.new_code, new_name: copy.new_name, new_currency: copy.currency, key_prefix: "", restart_numbers: copy.restart_numbers,
    };
    await deps.store.saveCompanies(p.id, [map]);
    if (from) {
      const pick = (...roles: SystemRole[]) => roles.map((r) => from.systems.find((s) => s.role === r && s.product === target)).find(Boolean);
      const wiring: [SystemRole, SystemRow | undefined][] = [
        ["source", pick("target_live", "target_test")], ["target_test", pick("target_test", "target_live")], ["target_live", pick("target_live", "target_test")],
      ];
      for (const [role, s] of wiring) {
        if (s) await deps.store.saveSystem(p.id, role, { product: target, config: { ...s.config }, secrets: s.secrets, status: "new", message: null, checked_at: null, info: {} });
      }
    }
  } else {
    await seedObjects(deps, p, (_id, _group, optional) => !optional);
  }
  await deps.audit({ id: p.id, label: `${p.ref} ${p.name}`, action: "create", note: kind === "copy" ? "Company copy" : "Migration" });
  return new Response(JSON.stringify({ id: p.id }), { status: 201, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

export async function getProject(deps: ApiDeps, id: string): Promise<ReturnType<typeof projectView>> {
  const p = await projectOf(deps.store, id);
  return projectView(deps, p.id);
}

const MAX_CONTROL = 50;

/** Account numbers as a list, or as text with commas, semicolons or line breaks between them. */
function accounts(v: unknown): string[] {
  const parts = typeof v === "string" ? v.split(/[,;\n]/) : list(v ?? [], "Control accounts", MAX_CONTROL);
  const out = parts.map((x) => str(x, "Control account", { max: 40 })).filter(Boolean);
  if (out.length > MAX_CONTROL) throw new ApiError(422, `Control accounts can have at most ${MAX_CONTROL} entries`);
  return [...new Set(out)];
}

/** After a new cut-over date the data is as of the wrong day: it is read again (or, from files, checked and tested again). */
async function dayChanged(deps: ApiDeps, p: ProjectRow): Promise<void> {
  const fresh = await deps.store.project(p.id);
  if (!fresh) return;
  const read = (await deps.store.objects(p.id)).some((o) => o.read_at);
  if (!read) return;
  if (fresh.access === "files") return changed(deps.store, fresh);
  await planRead(deps.store, fresh);
}

export async function patchProject(deps: ApiDeps, id: string, request: Request): Promise<void> {
  const p = await projectOf(deps.store, id);
  const b = await readJson(request);
  const patch: { name?: string; cutover?: string | null; options?: ProjectRow["options"] } = {};
  if (b.name !== undefined) patch.name = str(b.name, "Name", { max: MAX_NAME, required: true });
  const editable = async () => {
    assertOpen(p);
    if (await runningRun(deps.store, p.id)) throw new ApiError(409, "A run is going. Stop it before changing this");
    await assertAnswered(deps.store, p.id);
  };
  if (b.cutover !== undefined) {
    const c = isoDate(b.cutover, "Cut-over date");
    if (c !== p.cutover) {
      await editable();
      patch.cutover = c;
    }
  }
  if (b.control_accounts !== undefined) {
    const next = accounts(b.control_accounts);
    if (JSON.stringify(next) !== JSON.stringify(p.options.control_accounts ?? [])) {
      await editable();
      patch.options = { ...p.options, control_accounts: next };
    }
  }
  if (b.dimension_order !== undefined) {
    // The client's order of financial dimensions; the prerequisite check compares it with D365. It changes no record.
    const order = b.dimension_order === null ? "" : str(b.dimension_order, "Dimension order", { max: 200 });
    if (order !== (p.options.dimension_order ?? "")) patch.options = { ...(patch.options ?? p.options), dimension_order: order || undefined };
    if (patch.options && b.control_accounts === undefined && b.cutover === undefined) {
      await deps.store.updateProject(p.id, { options: patch.options });
      return;
    }
  }
  if (!Object.keys(patch).length) return;
  await deps.store.updateProject(p.id, patch);
  if (patch.cutover !== undefined || patch.options) {
    // The sign-off was given on the old values.
    if (p.stage === "signed_off") await deps.store.updateProject(p.id, { stage: "testing", signed_off_by: null, signed_off_at: null, signed_off_run: null });
    const now = { ...p, stage: p.stage === "signed_off" ? "testing" as const : p.stage };
    if (patch.cutover !== undefined) await dayChanged(deps, now);
    if (patch.options) await changed(deps.store, now, ["ledger_balances"]);
  }
}

export async function deleteProject(deps: ApiDeps, id: string): Promise<void> {
  const p = await projectOf(deps.store, id);
  await deps.store.stopJobs(p.id);
  await removeStoredFiles(deps, p.id);
  await deps.store.deleteProject(p.id);
  await deps.audit({ id: p.id, label: `${p.ref} ${p.name}`, action: "delete" });
}
