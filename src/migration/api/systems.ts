import type { OnlineProduct, ProjectRow, SourceCompany, SystemConfig, SystemRole, SystemRow, SystemSecrets } from "../contract";
import type { ApiDeps } from "./deps";
import { checkConfig } from "../online/client";
import { ApiError, cut, oneOf, readJson, str } from "./http";
import { assertEditable, projectOf } from "./guard";

const ROLES = ["source", "target_test", "target_live"] as const;

export function roleParam(v: string | undefined): SystemRole {
  return oneOf(v, "Role", ROLES);
}

/** Which product sits behind a role of this project; a bridge or file source has no online system. */
function productOf(p: ProjectRow, role: SystemRole): OnlineProduct {
  if (role === "source") {
    if (p.access !== "online" || (p.source_type !== "fo" && p.source_type !== "bc")) throw new ApiError(422, "This migration does not read the old system online");
    return p.source_type;
  }
  return p.target_type;
}

const same = (a: string | undefined, b: string | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

export async function saveSystem(deps: ApiDeps, id: string, roleText: string | undefined, request: Request): Promise<void> {
  const p = await projectOf(deps.store, id);
  const role = roleParam(roleText);
  await assertEditable(deps.store, p);
  const product = productOf(p, role);
  const b = await readJson(request);
  const config: SystemConfig = {
    url: str(b.url, "Address", { max: 200, required: true }),
    directory_id: str(b.directory_id, "Directory", { max: 100, required: true }),
    client_id: str(b.client_id, "Application id", { max: 100, required: true }),
  };
  const bad = checkConfig(product, config);
  if (bad) throw new ApiError(422, bad);
  const secret = b.client_secret === undefined || b.client_secret === null ? "" : str(b.client_secret, "Secret", { max: 500 });

  const old = (await deps.store.systems(p.id)).find((s) => s.role === role);
  const moved = !old || !same(old.config.url, config.url) || !same(old.config.directory_id, config.directory_id) || !same(old.config.client_id, config.client_id);
  const patch: Parameters<ApiDeps["store"]["saveSystem"]>[2] = { product, config };
  if (secret) {
    const secrets: SystemSecrets = { client_secret: secret };
    patch.secrets = deps.seal(JSON.stringify(secrets));
  } else if (moved) {
    // A stored secret can never travel to another directory, application or host: it is dropped with the old address.
    patch.secrets = null;
  }
  if (moved || secret) Object.assign(patch, { status: "new", message: null, checked_at: null });
  if (moved) patch.info = {};
  await deps.store.saveSystem(p.id, role, patch);
}

export async function testSystem(deps: ApiDeps, id: string, roleText: string | undefined): Promise<{ ok: boolean; message: string }> {
  const p = await projectOf(deps.store, id);
  const role = roleParam(roleText);
  const product = productOf(p, role);
  const system = (await deps.store.systems(p.id)).find((s) => s.role === role);
  if (!system) throw new ApiError(404, "Save the connection first");
  const done = async (ok: boolean, message: string, companies?: SourceCompany[]): Promise<{ ok: boolean; message: string }> => {
    await deps.store.saveSystem(p.id, role, {
      status: ok ? "ok" : "failed", message: ok ? null : message, checked_at: deps.now().toISOString(), ...(companies ? { info: { companies } } : {}),
    });
    return { ok, message };
  };
  if (!system.secrets) return done(false, "Enter the secret of the application");
  try {
    const client = await deps.runner.client(system as SystemRow);
    let companies: SourceCompany[];
    if (role === "source") {
      const pack = deps.runner.onlinePacks[product];
      if (!pack) return done(false, "This old system cannot be read online");
      companies = await pack.companies(client);
    } else {
      const r = await deps.runner.targets[p.target_type].test(client);
      if (!r.ok) return done(false, cut(r.message));
      companies = r.companies;
    }
    const result = await done(true, `Connected. ${companies.length} ${companies.length === 1 ? "company" : "companies"} found`, companies);
    if (role !== "source") await deps.store.addJobs([{ project_id: p.id, kind: "target_values", worker: "server" }]);
    return result;
  } catch (e) {
    return done(false, cut((e as Error).message || "The connection failed"));
  }
}
