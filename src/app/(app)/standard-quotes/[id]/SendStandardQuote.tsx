"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import EmailComposeModal from "@/components/EmailComposeModal";
import { useFeel } from "@/components/FeelProvider";

type Share = {
  recipient: string;
  vars: Record<string, string>;
  email: { subject: string; body: string };
  whatsapp_url: string | null;
};

// Send by e-mail and Send by WhatsApp for a Standard Quote. E-mail opens the shared compose dialog with the recipient (the quote's
// contact) and the wording filled in, so the person reads and can edit it before it goes; the PDF is attached by the route.
// WhatsApp opens the click-to-chat link with the signed PDF link in the message. Both are recorded on the quote's history.
export default function SendStandardQuote({ quoteId, quoteRef, resend }: { quoteId: string; quoteRef: string; resend?: boolean }) {
  const router = useRouter();
  const { toast } = useFeel();
  const [share, setShare] = useState<Share | null>(null);
  const [busy, setBusy] = useState<"email" | "wa" | null>(null);

  async function load(): Promise<Share | null> {
    try {
      const res = await fetch(`/api/standard-quotes/${quoteId}/share`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { toast({ text: (json as { error?: string }).error ?? "Could not prepare the message", tone: "error" }); return null; }
      return json as Share;
    } catch {
      toast({ text: "Network error", tone: "error" });
      return null;
    }
  }

  async function openEmail() {
    setBusy("email");
    const s = await load();
    setBusy(null);
    if (s) setShare(s);
  }

  async function openWhatsApp() {
    setBusy("wa");
    const s = await load();
    if (!s) { setBusy(null); return; }
    if (!s.whatsapp_url) { setBusy(null); toast({ text: "This customer has no phone number on file.", tone: "error" }); return; }
    window.open(s.whatsapp_url, "_blank", "noopener");
    await fetch(`/api/standard-quotes/${quoteId}/share`, { method: "POST" }).catch(() => undefined);
    setBusy(null);
    router.refresh();
  }

  return (
    <>
      <Button variant={resend ? "secondary" : "primary"} loading={busy === "email"} onClick={openEmail} data-guide="sq-send-email">{resend ? "Resend by email" : "Send by email"}</Button>
      <Button variant="secondary" loading={busy === "wa"} onClick={openWhatsApp} data-guide="sq-send-whatsapp">WhatsApp</Button>
      {share && (
        <EmailComposeModal
          quoteId={quoteId}
          endpoint={`/api/standard-quotes/${quoteId}/email`}
          title={`Email ${quoteRef}`}
          defaultRecipient={share.recipient || null}
          vars={share.vars}
          initial={share.email}
          onClose={() => setShare(null)}
          onSent={(to) => { setShare(null); toast({ text: `Sent to ${to}`, tone: "success" }); router.refresh(); }}
        />
      )}
    </>
  );
}
