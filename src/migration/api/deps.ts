import type { Store } from "../contract";
import type { RunnerDeps } from "../runner/deps";

export type AuditNote = { id: string; label: string; action: "create" | "update" | "delete"; note?: string };

/** Everything an address needs; tests pass the memory store and fakes. */
export type ApiDeps = {
  store: Store;
  userId: string | null;
  runner: RunnerDeps;
  seal(text: string): string;
  unseal(text: string): string;
  audit(p: AuditNote): Promise<void>;
  now(): Date;
  /** One metered AI call with a JSON schema; absent where AI cannot be used (cron, bridge). Throws HostError when the workspace has AI off. */
  ai?(call: { system: string; prompt: string; schema: Record<string, unknown> }): Promise<unknown>;
};

/** How a request becomes ApiDeps. The real one lives in gate.ts; it is the only place that talks to host/. */
export type Gate = {
  /** Admin of a workspace with the module on. Throws ApiError / HostError (401, 403, 404). */
  admin(): Promise<ApiDeps>;
  /** A bridge token -> deps of its workspace and its project; null for anything wrong (unknown, revoked, module off, project cleared). */
  bridge(token: string): Promise<{ deps: ApiDeps; projectId: string } | null>;
  /** Workspace ids to work for, or null when the cron secret is wrong. */
  cron(authorization: string | null): Promise<string[] | null>;
  forTenant(tenantId: string): Promise<ApiDeps>;
};
