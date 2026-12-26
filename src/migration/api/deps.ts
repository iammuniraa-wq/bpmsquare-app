import type { Store } from "../contract";
import type { RunnerDeps } from "../runner/deps";
import type { ModuleStore } from "../modules/store";

/** A PDF goes to the AI as it is; a Word file as its text, which also lets us check every quote against it. */
export type RequirementsInput = { kind: "pdf"; base64: string; pages: number | null } | { kind: "text"; text: string };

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
  ai?(call: { system: string; prompt: string; schema: Record<string, unknown>; /** PDFs the model reads itself. */ documents?: { pdfBase64: string }[] }): Promise<unknown>;
  /** The module files, answers and step states of a project. Absent where the SQL of the modules cannot be used (tests that do not need it). */
  modules?: ModuleStore;
  /** Whether the workspace has AI switched on. Absent = `ai` alone decides. */
  aiOn?(): Promise<boolean>;
  /** Reads a requirements document (PDF or Word) for the AI. Only the real host knows how. */
  readDocument?(name: string, bytes: Uint8Array): Promise<RequirementsInput>;
  /** Collects the file behind a link an admin typed. Throws with a message for the person. */
  readLink?(url: string): Promise<{ name: string; bytes: Uint8Array; store: string; host: string }>;
  /** Large files: the browser sends them to a private bucket and the server reads them back by path. Absent where there is no storage (tests). */
  staging?: {
    bucket: string;
    prepare(projectId: string, names: string[]): Promise<{ path: string; token: string }[]>;
    fetch(projectId: string, path: string): Promise<Uint8Array>;
    remove(projectId: string, path: string): Promise<void>;
    /** Keeps bytes in the project's folder and returns their path. */
    put(projectId: string, name: string, bytes: Uint8Array): Promise<string>;
  };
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
