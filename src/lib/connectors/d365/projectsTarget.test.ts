import { describe, it, expect } from "vitest";
import { buildTargetRecord, mapPullRow, projectStageKind } from "./mapping";
import { entityConfig } from "./catalog";
import { d365TargetFor } from "./types";

describe("the D365 Projects pull target follows the workspace's modules", () => {
  it("goes to workforce projects when the module is on, else contract projects, else the default", () => {
    expect(d365TargetFor("projects", { wfm_projects: true, contract_projects: true }).table).toBe("wfm_projects");
    expect(d365TargetFor("projects", { contract_projects: true }).table).toBe("contract_projects");
    expect(d365TargetFor("projects", {}).table).toBe("wfm_projects");
    expect(d365TargetFor("customers", { contract_projects: true }).table).toBe("accounts");
  });
  it("makes the project number the ERP id, and never renames an existing project", () => {
    const ins = buildTargetRecord("contract_projects", { name: "Hospital", code: "P26/01" }, true, (v) => v, "2026-01-01T00:00:00Z");
    expect(ins).toMatchObject({ name: "Hospital", erp_id: "P26/01", erp_system: "dynamics365" });
    expect(ins).not.toHaveProperty("code");
    const upd = buildTargetRecord("contract_projects", { name: "Hospital", code: "P26/01" }, false, (v) => v, "2026-01-01T00:00:00Z");
    expect(upd).not.toHaveProperty("name");
    expect(upd).toMatchObject({ erp_id: "P26/01", updated_at: "2026-01-01T00:00:00Z" });
  });
});

describe("the F&O project stage drives the contract project's status", () => {
  const ec = entityConfig({ product: "fo", entities: {} }, "projects")!;
  const row = (stage?: string) => ({ ProjectID: "P19/03", ProjectName: "Old job", dataAreaId: "pcbs", ...(stage ? { ProjectStage: stage } : {}) });
  it("reads ProjectStage by default, and a stored untouched map picks it up", () => {
    expect(ec.field_map.status).toBe("ProjectStage");
    const stored = entityConfig({ product: "fo", entities: { projects: { enabled: true, entity_set: "Projects", id_field: "ProjectID", field_map: { name: "ProjectName", code: "ProjectID", account_external_id: "CustomerAccount" } } } }, "projects")!;
    expect(stored.field_map.status).toBe("ProjectStage");
    const custom = entityConfig({ product: "fo", entities: { projects: { enabled: true, entity_set: "Projects", id_field: "ProjectID", field_map: { name: "MyName", code: "ProjectID" } } } }, "projects")!;
    expect(custom.field_map.status).toBeUndefined();
  });
  it("classifies stages", () => {
    expect(projectStageKind("Completed")).toBe("finished");
    expect(projectStageKind("Finished")).toBe("finished");
    expect(projectStageKind("InProcess")).toBe("running");
    expect(projectStageKind("Created")).toBe("other");
    expect(projectStageKind(null)).toBeNull();
  });
  it("closes a completed project, opens a new one, and changes nothing without a stage", () => {
    const done = mapPullRow("projects", ec, row("Completed"), "fo");
    if ("error" in done) throw new Error(done.error);
    expect(buildTargetRecord("contract_projects", done.values, true, (v) => v)).toMatchObject({ status: "closed", erp_id: "P19/03" });
    expect(buildTargetRecord("contract_projects", done.values, false, (v) => v)).toMatchObject({ status: "closed" });
    const live = mapPullRow("projects", ec, row("InProcess"), "fo");
    if ("error" in live) throw new Error(live.error);
    expect(buildTargetRecord("contract_projects", live.values, true, (v) => v)).toMatchObject({ status: "active" });
    expect(buildTargetRecord("contract_projects", live.values, false, (v) => v)).not.toHaveProperty("status");
    const none = mapPullRow("projects", ec, row(), "fo");
    if ("error" in none) throw new Error(none.error);
    expect(buildTargetRecord("contract_projects", none.values, true, (v) => v)).not.toHaveProperty("status");
    expect(buildTargetRecord("contract_projects", none.values, false, (v) => v)).not.toHaveProperty("status");
  });
  it("never writes the stage into workforce projects", () => {
    expect(buildTargetRecord("wfm_projects", { name: "X", status: "Completed" }, false, (v) => v)).not.toHaveProperty("status");
  });
});
