import "server-only";

type Client = { from: (table: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** True when `id` is empty (clearing a link) or names a row of `table` in this tenant. A foreign id taken from a request
 *  body must pass this before it is stored, or a read that follows the link can show another workspace's record. */
export async function refInTenant(client: Client, table: string, id: unknown, tenantId: string): Promise<boolean> {
  if (id === null || id === undefined || id === "") return true;
  if (typeof id !== "string") return false;
  const { data } = await client.from(table).select("id").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return !!data;
}
