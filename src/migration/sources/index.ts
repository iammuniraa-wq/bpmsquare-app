import type { BridgePack, OnlinePack, SourceType } from "../contract";
import { ax2009 } from "./ax2009";
import { ax2012 } from "./ax2012";
import { nav } from "./nav";
import { bcOnprem } from "./bcOnprem";
import { gp } from "./gp";
import { foSource } from "./fo";
import { bcSource } from "./bc";

// Adding an old system = one file and one line here.
export const BRIDGE_PACKS: Partial<Record<SourceType, BridgePack>> = { ax2009, ax2012, nav, bc_onprem: bcOnprem, gp };
export const ONLINE_PACKS: Partial<Record<SourceType, OnlinePack>> = { fo: foSource, bc: bcSource };
