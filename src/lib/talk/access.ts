import { OBJECT_FEATURE } from "@/lib/objectFeatureMap";

// A data list is offered only to a workspace that owns its module, as well as to a person whose role may view it. PURE. Without the
// first half an admin (unrestricted) was offered every list, whatever the workspace had bought.
export function featureAllowsSource(features: object | null | undefined, objectKey: string): boolean {
  const f = OBJECT_FEATURE[objectKey];
  return f === undefined || f === null || (features as Record<string, unknown> | null | undefined)?.[f] === true;
}
