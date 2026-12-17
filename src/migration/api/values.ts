import type { ListId, ObjectId } from "../contract";
import { LIST_IDS } from "../contract";
import { OBJECTS } from "../model/objects";
import type { ApiDeps } from "./deps";
import { ApiError, list, obj, oneOf, readJson, str, strOrNull } from "./http";
import { assertChangeable, changed, projectOf } from "./guard";

const MAX_ROWS = 500;

/** Objects whose records read this list, or whose codes are what the list offers. */
export function objectsOfList(l: ListId): ObjectId[] {
  return OBJECTS.filter((o) => o.provides === l || o.fields.some((f) => f.list === l || (f.id === "dimensions" && (l === "dimension_name" || l === "dimension_value")))).map((o) => o.id);
}

export async function saveValues(deps: ApiDeps, id: string, request: Request): Promise<void> {
  const p = await projectOf(deps.store, id);
  await assertChangeable(deps.store, p);
  const b = await readJson(request);
  const items = list(b.rows, "Values", MAX_ROWS).map((r) => {
    const o = obj(r, "Value");
    return {
      list: oneOf(o.list, "List", LIST_IDS),
      old_value: str(o.old_value, "Old value", { max: 200, required: true }),
      new_value: strOrNull(o.new_value, "New value", 200),
    };
  });
  if (!items.length) throw new ApiError(422, "Nothing to save");
  const lists = [...new Set(items.map((i) => i.list))];
  const used = new Map<string, number>();
  for (const l of lists) for (const v of await deps.store.values(p.id, l)) used.set(`${l}\u0001${v.old_value}`, v.used);
  await deps.store.saveValues(p.id, items.map((i) => ({ ...i, origin: i.new_value === null ? ("auto" as const) : ("user" as const), used: used.get(`${i.list}\u0001${i.old_value}`) ?? 0 })));
  const included = new Set((await deps.store.objects(p.id)).filter((o) => o.included).map((o) => o.object));
  const touched = [...new Set(lists.flatMap(objectsOfList))].filter((o) => included.has(o));
  await changed(deps.store, p, touched);
}
