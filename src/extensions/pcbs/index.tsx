/**
 * Precast Building Systems (PCBS) -- tenant extension. All PCBS-specific behaviour lives here; the standard product is untouched.
 */
import type { TenantExtension } from "@/extensions/types";
import base from "@/extensions/_base";
import { PCBS_ITEM_PUSH } from "./erpItemPush";

const pcbs: TenantExtension = {
  ...base,
  erpItemPushDefaults: () => PCBS_ITEM_PUSH,
};

export default pcbs;
