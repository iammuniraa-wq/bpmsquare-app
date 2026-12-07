import { describe, it, expect } from "vitest";
import { buildTargetRecord } from "./mapping";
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
