import "server-only";
import { loadActorNames } from "@/lib/actorNames";
import { photoKey } from "./evaluate";
import { signoffProblem } from "./signoff";
import { checkUploads, removeFiles, storeFiles, type QualityBody } from "./filesServer";
import { actorOf, CHECK_COLS, loadFiles, loadOne, loadSubjects, type FileRow, type QualityCtx, type SubjectRow } from "./server";
import type { Signoff } from "./types";
import type { QualityCheck } from "@/lib/types";

export type CheckBundle = { check: QualityCheck; subjects: SubjectRow[]; files: FileRow[] };

export async function loadCheck(req: QualityCtx, id: unknown): Promise<CheckBundle | null> {
  const check = await loadOne<QualityCheck>(req.admin, req.tenantId, "quality_checks", CHECK_COLS, id);
  if (!check) return null;
  const [subjects, files] = await Promise.all([
    loadSubjects(req.admin, req.tenantId, "check", [check.id]),
    loadFiles(req.admin, req.tenantId, "check", check.id),
  ]);
  return { check, subjects, files };
}

export const photoKeysOf = (files: readonly FileRow[]): Set<string> =>
  new Set(files.filter((f) => f.kind === "photo" && f.item_id).map((f) => photoKey(f.item_id!, f.subject_id, f.row_no)));

export const checkLabel = (c: { ref: string | null; template_name: string }): string => c.ref ?? c.template_name;

/**
 * The next sign-off of a check, with its signature stored. The caller writes `signoffs`; when that write fails it calls `undo`.
 * A check whose template has no role (or none left) has nothing to sign: `signoff` is null.
 */
export async function makeSignoff(req: QualityCtx, check: QualityCheck, sent: QualityBody): Promise<
  { ok: true; signoff: Signoff | null; asAdmin: boolean; undo: () => Promise<unknown> } | { ok: false; error: string }
> {
  const nothing = async () => {};
  const roles = check.definition.signoffs ?? [];
  if (roles.every((r) => check.signoffs.some((s) => s.role_id === r.id))) return { ok: true, signoff: null, asAdmin: false, undo: nothing };
  const text = (k: string) => (typeof sent.body[k] === "string" ? (sent.body[k] as string).trim() : "");
  const externalName = text("name").slice(0, 120);
  const decided = signoffProblem({
    roles, signed: check.signoffs, roleId: text("role_id") || null, userId: req.userId, admin: req.role === "admin",
    externalName, hasSignature: !!sent.signature,
  });
  if ("error" in decided) return { ok: false, error: decided.error };
  let fileId: string | null = null;
  if (sent.signature && decided.role.external) {
    const checked = await checkUploads([sent.signature], { imageOnly: true });
    if (!checked.ok) return checked;
    const stored = await storeFiles(req.admin, { tenantId: req.tenantId, userId: req.userId, ownerType: "check", ownerId: check.id, kind: "signature" }, checked.items);
    if (!stored.ok) return stored;
    fileId = stored.ids[0];
  }
  const who = decided.role.external ? externalName : (await actorOf(req)).name;
  const signoff: Signoff = { role_id: decided.role.id, label: decided.role.label, external: !!decided.role.external, user_id: req.userId, name: who, at: new Date().toISOString(), file_id: fileId };
  return { ok: true, signoff, asAdmin: decided.asAdmin, undo: fileId ? () => removeFiles(req.admin, req.tenantId, "check", check.id, fileId!) : nothing };
}

export const namesFor = (req: QualityCtx, ids: readonly (string | null)[]) => loadActorNames(req.admin, req.tenantId, ids);
