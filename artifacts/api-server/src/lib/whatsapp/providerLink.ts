/**
 * When a wa_contacts row may act for (and receive messages for) its provider: the provider's
 * profile still has this number, and, with PROVIDER_WHATSAPP_VERIFICATION_REQUIRED=true, it is
 * the number they verified (lib/providerWhatsapp.ts). Used by every query that sends a provider
 * something on WhatsApp, so alerts, statements and chat never reach an unproven number.
 */
export function providerVerificationRequired(): boolean {
  return process.env["PROVIDER_WHATSAPP_VERIFICATION_REQUIRED"] === "true";
}

/** SQL condition on a `wa_contacts` row (no parameters). */
export function providerLinkSql(): string {
  return `EXISTS (SELECT 1 FROM provider_profiles p WHERE p.id = wa_contacts.provider_id
    AND regexp_replace(coalesce(p.whatsapp, ''), '\\D', '', 'g') IN (wa_contacts.wa_id, substr(wa_contacts.wa_id, 4))
    ${providerVerificationRequired() ? "AND p.whatsapp_verified_number = wa_contacts.wa_id" : ""})`;
}
