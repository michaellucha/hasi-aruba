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

// One short marker for every language (Hasi Design): "tel." and "email" read the same in en, es and pap;
// the lock says "hidden on purpose", not "broken".
export const HIDDEN_NUMBER = "[🔒 tel.]";
export const HIDDEN_EMAIL = "[🔒 email]";

const MAIL_DOMAINS = "gmail|hotmail|yahoo|outlook|icloud|live|msn|aol|setarnet|protonmail|proton";
const EMAIL_RE = new RegExp(
  // name@domain(.tld) and "maria@gmail"; with spaces only when a domain ending follows ("maria @ gmail.com")
  String.raw`[\w.+-]{2,}@[a-z0-9-]{2,}(?:\.[a-z]{2,})*|[\w.+-]{2,}\s+@\s+[a-z0-9-]{2,}(?:\s*\.\s*[a-z]{2,})+` +
  // maria(at)gmail.com, maria [at] gmail dot com, maria at gmail dot com
  String.raw`|[\w.+-]{2,}\s*(?:\(at\)|\[at\]|\s+at\s+(?=(?:${MAIL_DOMAINS})\b))\s*[a-z0-9-]{2,}(?:\s*(?:\.|\(dot\)|\[dot\]|\s+dot\s+)\s*[a-z]{2,})*`,
  "gi");
// @handles of Instagram, TikTok and the like ("instagram @mariela.aw", "IG: mariela.aw").
// A platform word followed by ":" or "@" and a name, or by a handle-like name ("mariela.aw", "rudy_fix1");
// a bare "@name" when it looks like a handle (a dot, underscore or digit in it, or 6+ characters).
// Ordinary words stay: "facebook ayer", "snap the lid", "@home".
const HANDLE_RE = /\b(?:instagram|insta|ig|tiktok|facebook|fb|telegram|snapchat)\b(?:\s*[:@]\s*@?[a-z0-9_][\w.]{2,}|\s+@?(?=[\w.]*[._\d])[a-z0-9_][\w.]{2,})|(?<![\w@])@(?:(?=[\w.]*[._\d])[a-z_][\w.]{2,}|[a-z_][\w.]{5,})/gi;
const WA_LINK_RE = /(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|t\.me)\/\S+/gi;
// Digits with up to two separators between them: spaces, brackets, dots, slashes and dashes
// ("564 34 80", "564.3480", "+297.564.3480", "(297) 564-3480").
const DIGITS_RE = /(?:\+|\b00)?\d(?:[\s().\/-]{0,3}\d)+/g;
/** A real calendar date ("2026-11-16", "16/11/2026", "1.11.26"), not just three groups of digits ("56 43 480"). */
function isDate(t: string): boolean {
  const g = t.split(/[-\s./]+/).map(Number);
  if (g.length !== 3 || g.some((x) => !Number.isFinite(x))) return false;
  const parts = t.split(/[-\s./]+/);
  if (parts[0].length === 4) return g[1] >= 1 && g[1] <= 12 && g[2] >= 1 && g[2] <= 31;
  return parts[2].length >= 2 && parts[2].length <= 4 && g[0] >= 1 && g[0] <= 31 && g[1] >= 1 && g[1] <= 12;
}
const TIME_RANGE_RE = /^(\d{1,2})[.:]?(\d{2})\s*-\s*(\d{1,2})[.:]?(\d{2})$/;
/** "9.30-11.00", "1400-1600": both sides real clock times ("564-3480" is not 5:64-34:80). */
function isTimeRange(t: string): boolean {
  const m = TIME_RANGE_RE.exec(t);
  return !!m && Number(m[1]) <= 23 && Number(m[2]) <= 59 && Number(m[3]) <= 23 && Number(m[4]) <= 59;
}
const THOUSANDS_RE = /^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?$/;
const MONEY_BEFORE_RE = /(?:awg|afl|ƒ|fl\.?|florin(?:es)?|usd|us\$|\$|€|eur)\s*$/i;
const MONEY_AFTER_RE = /^\s*(?:awg|afl|ƒ|fl\b|florin|usd|dollar|euro|eur)/i;

/**
 * A run of digits is an Aruban phone number when it has exactly 7 digits (local), 10 starting
 * with 297, or 7 or more after "+" or "00" — and does not have the shape of a date, a time range or
 * an amount. "1400-1600", "2026 2027", "9000-12000 BTU" and order numbers have 8 or more digits.
 */
function phoneLike(m: string, before: string, after: string): boolean {
  const t = m.trim();
  const digits = t.replace(/\D/g, "");
  const prefixed = /^(?:\+|00)/.test(t);
  if (!(digits.length === 7 || (digits.length === 10 && digits.startsWith("297")) || (prefixed && digits.length >= 7))) return false;
  if (prefixed || digits.startsWith("297")) return true;
  if (isDate(t) || isTimeRange(t) || THOUSANDS_RE.test(t)) return false;
  if (MONEY_BEFORE_RE.test(before) || MONEY_AFTER_RE.test(after)) return false;
  return true;
}

/** Full-width and other compatibility digits ("５６４３４８０") read as plain digits. */
const plainDigits = (s: string) => s.replace(/[\uFF10-\uFF19]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xFF10 + 48));

/**
 * Text one side wrote, as the other side of a Hasi Public job may read it: phone numbers, email
 * addresses, WhatsApp links and social handles are replaced by a short note. The Hasi team keeps
 * the original. Returns the text and whether anything was hidden.
 */
export function maskContact(text: string | null | undefined): { text: string; hidden: boolean } {
  const raw = plainDigits(text ?? "");
  let hidden = false;
  const out = raw
    .replace(WA_LINK_RE, () => { hidden = true; return HIDDEN_NUMBER; })
    .replace(EMAIL_RE, () => { hidden = true; return HIDDEN_EMAIL; })
    .replace(HANDLE_RE, () => { hidden = true; return HIDDEN_EMAIL; })
    .replace(DIGITS_RE, (m, offset: number, all: string) => {
      if (!phoneLike(m, all.slice(Math.max(0, offset - 12), offset), all.slice(offset + m.length, offset + m.length + 10))) return m;
      hidden = true;
      // Keep a space or bracket that was part of the match at its ends out of the note.
      const lead = /^[\s(]+/.exec(m)?.[0] ?? "";
      return `${lead}${HIDDEN_NUMBER}`;
    });
  return { text: hidden ? out : (text ?? ""), hidden };
}

/** A provider's name as customers and the public see it (a number or email in it is hidden). */
export const publicName = (name: string | null | undefined, fallback = "Provider"): string => masked(name ?? "") || fallback;

/** maskContact for a field that may be null. */
export const masked = <T extends string | null | undefined>(text: T): T => (text ? (maskContact(text).text as T) : text);
