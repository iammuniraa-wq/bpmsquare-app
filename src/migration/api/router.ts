import type { ApiDeps, Gate } from "./deps";
import { realGate } from "./gate";
import { ApiError, errorResponse, json } from "./http";
import * as actions from "./actions";
import * as bridge from "./bridge";
import * as build from "./build";
import * as companies from "./companies";
import { runCron } from "./cron";
import * as files from "./files";
import * as mapping from "./mapping";
import * as modules from "./modules";
import * as steps from "./moduleSteps";
import * as tabs from "./moduleTabs";
import * as objects from "./objects";
import * as building from "./building";
import * as proof from "./proof";
import * as projects from "./projects";
import * as systems from "./systems";
import * as values from "./values";
import { totalsView } from "./view";

type Ctx = { deps: ApiDeps; request: Request; id: string; rest: string[]; url: URL };

const pass = <T>(body: T): Response => json(body);
const created = (body: unknown): Response => json(body, 201);

// One handler per method and path shape. Every project address has the project id first; the handler looks the project up before anything else.
async function projectRoute(c: Ctx): Promise<Response> {
  const { deps, request, id, rest, url } = c;
  const m = request.method;
  const [a, b, d] = rest;
  const no = (): never => {
    throw new ApiError(404, "Not found");
  };

  if (!a) {
    if (m === "GET") return pass(await projects.getProject(deps, id));
    if (m === "PATCH") {
      await projects.patchProject(deps, id, request);
      return pass(await projects.getProject(deps, id));
    }
    if (m === "DELETE") {
      await projects.deleteProject(deps, id);
      return pass({ ok: true });
    }
    return no();
  }
  if (a === "systems" && b) {
    if (rest.length === 2 && m === "PUT") {
      await systems.saveSystem(deps, id, b, request);
      return pass(await projects.getProject(deps, id));
    }
    if (rest.length === 3 && d === "test" && m === "POST") return pass(await systems.testSystem(deps, id, b));
    return no();
  }
  if (a === "bridge") {
    if (rest.length === 1 && m === "POST") return created(await bridge.createBridge(deps, id));
    if (rest.length === 1 && m === "DELETE") {
      await bridge.revokeBridge(deps, id);
      return pass(await projects.getProject(deps, id));
    }
    if (rest.length === 2 && b === "program" && m === "GET") return bridge.program(deps, id, request);
    return no();
  }
  if (a === "companies" && rest.length === 1 && m === "PUT") {
    await companies.saveCompanies(deps, id, request);
    return pass(await projects.getProject(deps, id));
  }
  if (a === "objects" && b) {
    if (rest.length === 2) {
      if (m === "GET") return pass(await objects.getObject(deps, id, b));
      if (m === "PATCH") {
        await objects.patchObject(deps, id, b, request);
        return pass(await objects.getObject(deps, id, b));
      }
      return no();
    }
    if (rest.length === 3 && m === "GET" && d === "records") return pass(await objects.getRecords(deps, id, b, url));
    if (rest.length === 3 && m === "GET" && d === "template") return files.template(deps, id, b);
    if (rest.length === 3 && m === "POST" && d === "file") return pass(await files.upload(deps, id, b, request));
    if (rest.length === 3 && m === "POST" && d === "model") return pass(await mapping.readModel(deps, id, b));
    if (rest.length === 3 && m === "POST" && d === "propose") return pass(await mapping.propose(deps, id, b));
    if (rest.length === 3 && m === "PATCH" && d === "proposal") return pass(await mapping.patchProposal(deps, id, b, request));
    if (rest.length === 3 && m === "PUT" && d === "keep") return pass(await mapping.putKeep(deps, id, b, request));
    return no();
  }
  if (a === "build") {
    if (rest.length === 1 && m === "GET") return pass(await build.getBuild(deps, id));
    if (rest.length === 2 && b === "check" && m === "POST") return pass(await build.checkBuild(deps, id));
    if (rest.length === 3 && b === "levels" && m === "PUT") return pass(await build.markLevel(deps, id, d, request));
    return no();
  }
  if (a === "building") {
    // Temporary (P2): removed in P7 with the old screens.
    if (rest.length === 2 && b === "proof" && m === "POST") return pass(await proof.run(deps, id, request));
    if (rest.length === 1 && m === "GET") return pass(await building.getBuilding(deps, id, url));
    if (rest.length === 2 && b === "read" && m === "POST") return pass(await building.read(deps, id, request));
    if (rest.length === 2 && b === "answer" && m === "POST") return pass(await building.answer(deps, id, request));
    if (rest.length === 2 && b === "answer" && m === "DELETE") return pass(await building.undo(deps, id));
    if (rest.length === 2 && b === "later" && m === "POST") return pass(await building.later(deps, id, request));
    if (rest.length === 2 && b === "say" && m === "POST") return pass(await building.sayIt(deps, id, request));
    if (rest.length === 2 && b === "load" && m === "POST") return pass(await building.load(deps, id, request));
    if (rest.length === 2 && b === "link" && m === "POST") return pass(await modules.linkFile(deps, id, request));
    if (rest.length === 2 && b === "hand" && m === "POST") return pass(await building.hand(deps, id, request));
    if (rest.length === 3 && b === "floors" && m === "GET") return pass(await building.getFloor(deps, id, d, url));
    if (rest.length === 4 && b === "items" && m === "GET") return pass(await building.getItem(deps, id, d, rest[3], url));
    return no();
  }
  if (a === "modules") return modulesRoute(c);
  if (a === "values" && rest.length === 1 && m === "PUT") {
    await values.saveValues(deps, id, request);
    return pass(await projects.getProject(deps, id));
  }
  if (a === "totals" && rest.length === 1 && m === "GET") return pass(await totalsView(deps, id));
  if (a === "checked" && rest.length === 1 && m === "PUT") return pass(await actions.checkTotal(deps, id, request));
  if (rest.length === 1 && m === "POST") {
    switch (a) {
      case "read": return pass(await actions.read(deps, id));
      case "check": return pass(await actions.check(deps, id));
      case "runs": return pass(await actions.startRun(deps, id));
      case "stop": return pass(await actions.stop(deps, id));
      case "sign": return pass(await actions.sign(deps, id));
      case "final": return pass(await actions.final(deps, id));
      case "clear": return pass(await actions.clear(deps, id));
      case "tick": return pass(await actions.tickProject(deps, id));
    }
  }
  return no();
}

// projects/:id/modules ...  Every address names the module and the step in the path; the handlers look both up in the module definitions.
async function modulesRoute(c: Ctx): Promise<Response> {
  const { deps, request, id, rest } = c;
  const m = request.method;
  const [, a, b, d, e, f] = rest;
  const no = (): never => {
    throw new ApiError(404, "Not found");
  };
  if (!a) return m === "GET" ? pass(await modules.listModules(deps, id)) : no();
  if (a === "files") {
    if (!b && m === "POST") return pass(await modules.dropFiles(deps, id, request));
    if (b === "prepare" && !d && m === "POST") return pass(await modules.prepareStaged(deps, id, request));
    if (b === "staged" && !d && m === "POST") return pass(await modules.readStaged(deps, id, request));
    if (b && d === "read" && m === "POST") return pass(await modules.rereadFile(deps, id, b, request));
    if (b && !d && m === "DELETE") return pass(await modules.deleteFile(deps, id, b));
    return no();
  }
  if (!b) return m === "GET" ? pass(await modules.getModule(deps, id, a)) : no();
  if (b === "answers" && m === "PUT") return pass(await modules.putAnswer(deps, id, a, request));
  if (b === "load" && m === "POST") return pass(await modules.load(deps, id, a));
  if (b === "corrections" && !d && m === "GET") return pass(await tabs.getCorrections(deps, id, a));
  if (b === "exists" && !d && m === "POST") return pass(await tabs.getExists(deps, id, a, request));
  if (b === "push") {
    if (!d && m === "GET") return pass(await tabs.getPush(deps, id, a, c.url));
    if (!d && m === "POST") return pass(await tabs.pushNext(deps, id, a, request));
    if (d === "mark" && m === "POST") return pass(await tabs.markPushed(deps, id, a, request));
    return no();
  }
  if (b === "prereqs" && d && m === "PUT") return pass(await modules.putPrereq(deps, id, a, d, request));
  if (b !== "steps" || !d) return no();
  if (!e) return m === "GET" ? pass(await steps.getStep(deps, id, a, d)) : no();
  if (f) return no();
  if (e === "template" && m === "GET") return steps.template(deps, id, a, d);
  if (e === "data" && m === "GET") return steps.dataFile(deps, id, a, d);
  if (m === "POST") {
    switch (e) {
      case "file": return pass(await steps.stepFile(deps, id, a, d, request));
      case "fields": return pass(await steps.readFields(deps, id, a, d, request));
      case "propose": return pass(await steps.propose(deps, id, a, d));
      case "check": return pass(await steps.check(deps, id, a, d));
      case "approve": return pass(await steps.approve(deps, id, a, d));
      case "tick": return pass(await steps.tick(deps, id, a, d, request));
      case "posting": return pass(await steps.proposePosting(deps, id, a, d));
      case "confirm": return pass(await steps.confirmPosting(deps, id, a, d));
    }
  }
  if (m === "PUT" && e === "input") return pass(await modules.setInput(deps, id, a, d, request));
  if (m === "PUT" && e === "move") return pass(await tabs.setMove(deps, id, a, d, request));
  if (m === "POST" && e === "fix") return pass(await tabs.fixCorrection(deps, id, a, d, request));
  if (m === "PATCH" && e === "proposal") return pass(await steps.patchProposal(deps, id, a, d, request));
  if (m === "PUT" && e === "account") return pass(await steps.setPostingAccount(deps, id, a, d, request));
  if (m === "PUT" && e === "recon") return pass(await steps.putRecon(deps, id, a, d, request));
  if (m === "DELETE" && e === "approve") return pass(await steps.reopen(deps, id, a, d));
  return no();
}

async function bridgeRoute(gate: Gate, request: Request, path: string[]): Promise<Response> {
  if (request.method !== "POST" || path.length !== 2 || !["hello", "next", "rows"].includes(path[1])) throw new ApiError(404, "Not found");
  const token = bridge.bearer(request);
  const found = token ? await gate.bridge(token) : null;
  if (!found) return json({ error: "The bridge token is not valid" }, 401);
  if (path[1] === "hello") return bridge.hello(found.deps, found.projectId, request);
  if (path[1] === "next") return bridge.next(found.deps, found.projectId);
  return bridge.rows(found.deps, found.projectId, request);
}

async function cronRoute(gate: Gate, request: Request): Promise<Response> {
  if (request.method !== "GET") throw new ApiError(404, "Not found");
  const tenants = await gate.cron(request.headers.get("authorization"));
  if (!tenants) return json({ error: "Not allowed" }, 401);
  return json(await runCron(gate, tenants));
}

/** The one entry of the product's web addresses; the catch-all route under /api/migration calls this and nothing else. */
export async function handle(request: Request, path: string[], gate: Gate = realGate()): Promise<Response> {
  try {
    const [first, ...rest] = path;
    if (first === "cron") return await cronRoute(gate, request);
    if (first === "bridge") return await bridgeRoute(gate, request, path);
    if (first !== "projects") throw new ApiError(404, "Not found");
    const deps = await gate.admin();
    const url = new URL(request.url);
    if (!rest.length) {
      if (request.method === "GET") return pass(await projects.listProjects(deps));
      if (request.method === "POST") return await projects.createProject(deps, request);
      throw new ApiError(404, "Not found");
    }
    return await projectRoute({ deps, request, id: rest[0], rest: rest.slice(1), url });
  } catch (e) {
    return errorResponse(e);
  }
}
