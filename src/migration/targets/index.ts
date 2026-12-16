import type { TargetAdapter, TargetType } from "../contract";
import { foTarget } from "./fo";
import { bcTarget } from "./bc";

// Adding a new system = one folder and one line here.
export const TARGETS: Record<TargetType, TargetAdapter> = { fo: foTarget, bc: bcTarget };
