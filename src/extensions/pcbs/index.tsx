/**
 * Precast Building Systems (PCBS) -- tenant extension. All PCBS-specific behaviour lives here; the standard product is untouched.
 */
import type { TenantExtension } from "@/extensions/types";
import base from "@/extensions/_base";
import { PCBS_ITEM_PUSH } from "./erpItemPush";
import { PCBS_PROJECT_CREATE } from "./erpProjectCreate";
import { PCBS_ELEMENT_ITEMS } from "./elementItems";
import { PCBS_CAD_MAPPING } from "./cadMapping";
import { PCBS_ELEMENTS_STARTER } from "./estimator/elements";
import { PCBS_HOLLOW_CORE_STARTER } from "./estimator/hollowCore";

const pcbs: TenantExtension = {
  ...base,
  erpItemPushDefaults: () => PCBS_ITEM_PUSH,
  erpProjectCreateDefaults: () => PCBS_PROJECT_CREATE,
  productionPlanDefaults: () => ({ workingDays: [6, 0, 1, 2, 3, 4], hollowCoreTypes: ["HC", "HCS"] }),
  elementItemDefaults: () => PCBS_ELEMENT_ITEMS,
  quoteAutoSections: () => [
    { heading: "LIST OF DRAWINGS:", kind: "drawings" },
    { heading: "LIST OF P.C. PRODUCTS:", kind: "products" },
  ],
  cadMappingDefaults: () => PCBS_CAD_MAPPING,
  estimateStarters: () => [
    { ...PCBS_HOLLOW_CORE_STARTER, locked: true },
    { ...PCBS_ELEMENTS_STARTER, locked: true },
  ],
};

export default pcbs;
