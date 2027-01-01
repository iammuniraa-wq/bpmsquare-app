import { NextResponse, type NextRequest } from "next/server";
import { getTenant } from "@/lib/tenant";
import { buildAbsoluteUrl } from "@/lib/quotePublicLink";
import { buildWhatsAppLink, sanitizePhoneForWhatsApp } from "@/lib/whatsapp";
import { bad, guard } from "@/lib/logistics/server";
import { loadDelivery } from "@/lib/logistics/deliveryServer";
import { deliveryPublicPdfPath, signDeliveryToken } from "@/lib/logistics/deliveryPublicLink";

// A wa.me link with the message and the signed delivery-note link ready; the person presses send.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const row = await loadDelivery(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const { admin, tenantId } = ctx;
  const [contact, account, tenant] = await Promise.all([
    row.contact_id ? admin.from("contacts").select("*").eq("id", row.contact_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
    row.account_id ? admin.from("accounts").select("*").eq("id", row.account_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
    getTenant(),
  ]);
  const { decryptAccount, decryptContact } = await import("@/lib/encryption");
  const person = contact.data ? decryptContact(contact.data) : null;
  const company = account.data ? decryptAccount(account.data) : null;
  const phone = sanitizePhoneForWhatsApp((person as { phone?: string } | null)?.phone || (company as { phone?: string } | null)?.phone);
  const token = signDeliveryToken(row.id);
  const link = token ? await buildAbsoluteUrl(deliveryPublicPdfPath(row.id, token)) : null;
  const message = `Hello ${(person as { name?: string } | null)?.name ?? (company as { name?: string } | null)?.name ?? "there"}, here is delivery note ${row.ref} from ${tenant?.name ?? "our team"}.${link ? `\n${link}` : ""}`;
  return NextResponse.json({ whatsapp_url: phone ? buildWhatsAppLink(phone, message) : null, public_pdf_url: link });
}
