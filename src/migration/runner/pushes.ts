import type { ModuleStore } from "../modules/store";
import type { PushState, StepExtra } from "../modules/types";

// Where a load writes down how a list or an object went into one company. The live system has its own keys, so the test state never answers for it.

export const pushKey = (company: string, system: "test" | "live"): string => (system === "live" ? `live:${company}` : company);

export async function savePush(modules: ModuleStore, projectId: string, module: string, step: string, key: string, push: PushState, mut?: (e: StepExtra) => StepExtra): Promise<void> {
  const row = await modules.step(projectId, module, step);
  const extra: StepExtra = { ...(row?.extra ?? {}), pushes: { ...(row?.extra.pushes ?? {}), [key]: push } };
  await modules.saveStep(projectId, module, step, { extra: mut ? mut(extra) : extra });
}
