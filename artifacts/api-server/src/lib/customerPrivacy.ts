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
