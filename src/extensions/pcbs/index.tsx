/**
 * Precast Building Systems (PCBS) -- tenant extension. All PCBS-specific behaviour lives here; the standard product is untouched.
 */
import type { TenantExtension } from "@/extensions/types";
import base from "@/extensions/_base";
import { PCBS_ITEM_PUSH } from "./erpItemPush";
import { PCBS_ELEMENT_ITEMS } from "./elementItems";

const pcbs: TenantExtension = {
  ...base,
  erpItemPushDefaults: () => PCBS_ITEM_PUSH,
  elementItemDefaults: () => PCBS_ELEMENT_ITEMS,
};

export default pcbs;
