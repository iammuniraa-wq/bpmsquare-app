import { renderTemplate } from "@/lib/emailTemplates";

// The default wording of a Standard Quote e-mail, shared by the send route and the preview the Send dialog shows, so what the person
// reads before pressing Send is what goes out.
export const SQ_EMAIL_SUBJECT = "Quotation {{quote_ref}} from {{company_name}}";
export const SQ_EMAIL_BODY = "Dear {{customer_name}},\n\nPlease find attached our quotation {{quote_ref}}.\n\nRegards,\n{{company_name}}";

export const standardQuoteEmailDefaults = (vars: Record<string, string>) => ({
  subject: renderTemplate(SQ_EMAIL_SUBJECT, vars),
  body: renderTemplate(SQ_EMAIL_BODY, vars),
});
