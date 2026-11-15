/**
 * What a provider may know about a customer of a Hasi Public job.
 *
 * A provider never gets the customer's phone number, WhatsApp number or email address: with those
 * a job can be taken outside Hasi. They talk in the Hasi chat (on the website, or on WhatsApp
 * through the Hasi number, which hides both numbers). The provider sees a short name only.
 */

/** The customer's name as a provider sees it: first name and the initial of the last name ("Michael R."). */
export function providerFacingName(fullName: string | null | undefined): string {
  const name = (fullName ?? "").trim();
  // A "name" that is really a phone number or an email address (some WhatsApp profile names are) is not shown.
  if (!name || /@|\d{5,}/.test(name.replace(/[\s().+-]/g, ""))) return "Customer";
  const parts = name.split(/\s+/).filter(Boolean);
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  const initial = /^\p{L}/u.test(last) ? ` ${last[0].toUpperCase()}.` : "";
  return `${parts[0]}${initial}`.slice(0, 40);
}

/** Fields of a job row that are for Hasi only and never go to a provider. */
export function withoutPrivateJobFields<T extends Record<string, unknown>>(job: T): Omit<T, "antiBypassToken" | "antiBypassSentAt" | "antiBypassReminderSentAt"> {
  const { antiBypassToken: _t, antiBypassSentAt: _s, antiBypassReminderSentAt: _r, ...rest } = job;
  return rest;
}

export const HIDDEN_NUMBER = "[número oculto / number hidden]";
export const HIDDEN_EMAIL = "[correo oculto / email hidden]";

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const WA_LINK_RE = /(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)\/\S+/gi;
// Seven or more digits, written together or with spaces, dashes or brackets ("+297 564 3480",
// "564-3480", "5643480"). Aruban numbers have seven digits; prices and house numbers have fewer.
const PHONE_RE = /(?:\+|\b00)?\d(?:[\s()-]{0,2}\d){6,}/g;
const DATE_RE = /^(?:\d{4}[-\s]\d{1,2}[-\s]\d{1,2}|\d{1,2}[-\s]\d{1,2}[-\s]\d{4})$/;
/** A run of digits reads as a phone number when it has a country prefix or a group of four or more digits (not "150 200 250"). */
const phoneLike = (m: string) => /^(?:\+|00)/.test(m) || m.replace(/\D/g, "").startsWith("297") || m.split(/\D+/).some((g) => g.length >= 4);

/**
 * Text one side wrote, as the other side of a Hasi Public job may read it: phone numbers, email
 * addresses and WhatsApp links are replaced by a short note. The Hasi team keeps the original.
 * Returns the text and whether anything was hidden.
 */
export function maskContact(text: string | null | undefined): { text: string; hidden: boolean } {
  const raw = text ?? "";
  let hidden = false;
  const out = raw
    .replace(WA_LINK_RE, () => { hidden = true; return HIDDEN_NUMBER; })
    .replace(EMAIL_RE, () => { hidden = true; return HIDDEN_EMAIL; })
    .replace(PHONE_RE, (m) => {
      if (DATE_RE.test(m.trim()) || !phoneLike(m)) return m; // 2026-11-15, 15-11-2026, "150 200 250"
      hidden = true;
      return HIDDEN_NUMBER;
    });
  return { text: out, hidden };
}

/** maskContact for a field that may be null. */
export const masked = <T extends string | null | undefined>(text: T): T => (text ? (maskContact(text).text as T) : text);
