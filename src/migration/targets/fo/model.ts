import type { ModelField, ObjectId, OnlineClient } from "../../contract";

// The full field list of the entity an added field lands in (the last file of the object, entities.ts), read from the metadata service.
// UNVERIFIED against a live environment except the shape: Name, DataType, IsMandatory, IsKey per property (d365fo.integrations reads the same).
export const PUBLIC_ENTITY: Partial<Record<ObjectId, string>> = {
  customers: "CustomerV3", vendors: "VendorV2", items: "ReleasedProductV2", bank_accounts: "BankAccount", main_accounts: "MainAccount",
  customer_groups: "CustomerGroup", vendor_groups: "VendorGroup", units: "UnitOfMeasure", warehouses: "Warehouse", payment_terms: "PaymentTerm",
};

type Prop = { Name?: unknown; DataType?: unknown; TypeName?: unknown; IsMandatory?: unknown; IsKey?: unknown; ConfigurationEnabled?: unknown; AllowEdit?: unknown; AllowEditOnCreate?: unknown };

/** "CustomerAccount" -> "Customer account"; "DefaultDimensionDisplayValue" -> "Default dimension display value". */
export function words(name: string): string {
  const w = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").trim();
  return w ? w[0].toUpperCase() + w.slice(1).replace(/ ([A-Z])(?=[a-z])/g, (_, c: string) => ` ${c.toLowerCase()}`) : name;
}

/** Fields that can be written: switched on by configuration, and not computed. dataAreaId is the company and is always set by us. */
export function modelFields(props: readonly Prop[]): ModelField[] {
  const out: ModelField[] = [];
  const seen = new Set<string>();
  for (const p of props) {
    const name = typeof p.Name === "string" ? p.Name.trim() : "";
    if (!/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(name) || seen.has(name.toLowerCase()) || name.toLowerCase() === "dataareaid") continue;
    if (p.ConfigurationEnabled === false) continue;
    if (p.AllowEdit === false && p.AllowEditOnCreate === false) continue;
    seen.add(name.toLowerCase());
    out.push({ name, label: words(name), type: String(p.DataType ?? p.TypeName ?? "String"), required: p.IsMandatory === true, key: p.IsKey === true });
  }
  return out;
}

export async function entityFields(client: OnlineClient, object: ObjectId): Promise<{ entity: string; fields: ModelField[] } | null> {
  const entity = PUBLIC_ENTITY[object];
  if (!entity) return null;
  const r = await client.get<{ Properties?: Prop[]; value?: { Properties?: Prop[] }[] }>(`/Metadata/PublicEntities('${entity}')`);
  const props = r?.Properties ?? r?.value?.[0]?.Properties ?? [];
  return { entity, fields: modelFields(props) };
}

/** The same read by the entity's own name (a module step that has no object of the common model). A name that is not a plain identifier is refused. */
export async function entityFieldsByName(client: OnlineClient, entity: string): Promise<{ entity: string; fields: ModelField[]; set: string | null; company: boolean | null }> {
  if (!/^[A-Za-z][A-Za-z0-9_]{1,59}$/.test(entity)) throw new Error("That is not an entity name");
  type Meta = { Properties?: Prop[]; EntitySetName?: unknown; PublicCollectionName?: unknown };
  const r = await client.get<Meta & { value?: Meta[] }>(`/Metadata/PublicEntities('${entity}')`);
  const one: Meta = r?.value?.[0] ?? r ?? {};
  const props = one.Properties ?? [];
  // UNVERIFIED: that the metadata names its collection (EntitySetName or PublicCollectionName). Without it the step cannot be read back and says so.
  const set = [one.EntitySetName, one.PublicCollectionName].find((v): v is string => typeof v === "string" && /^[A-Za-z][A-Za-z0-9_]{1,59}$/.test(v)) ?? null;
  // An entity of one company carries dataAreaId; one without it is shared by every company (a copy shares it, it does not copy it).
  const company = props.length ? props.some((p) => typeof p.Name === "string" && p.Name.toLowerCase() === "dataareaid") : null;
  return { entity, fields: modelFields(props), set, company };
}
