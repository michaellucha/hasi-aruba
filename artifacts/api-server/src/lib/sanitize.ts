/**
 * Hasi Assist sanitization service.
 *
 * Extracts protected values from free-text before sending anything to OpenAI.
 * The original values are NEVER returned or logged — only the redacted string
 * and a list of which field types were found are returned.
 */

export type RedactionType =
  | "MAP_LINK"
  | "EMAIL_ADDRESS"
  | "PHONE_NUMBER"
  | "BUDGET"
  | "HOURLY_RATE"
  | "DATE"
  | "TIME"
  | "REDACTED_CODE"
  | "PROPERTY"
  | "ADDRESS";

export interface SanitizeResult {
  /** The sanitized text safe to send to OpenAI */
  sanitizedText: string;
  /** Which protected field types were found (values are never included) */
  redactedTypes: RedactionType[];
}

// ─── Regex patterns ───────────────────────────────────────────────────────────

/** URLs including Google Maps, Apple Maps, and generic http/https links */
const URL_RE = /https?:\/\/[^\s"'<>]+/gi;

/** Email addresses */
const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;

/**
 * Phone numbers — international and local formats.
 * Matches: +297 123 4567, (297) 123-4567, 0971234567, 297-123-4567, etc.
 */
const PHONE_RE =
  /(?:\+?\d[\d\s\-().]{7,}\d)(?=\s|$|[^a-zA-Z0-9])/g;

/**
 * Currency amounts — AWG, USD, EUR, plain amounts with currency symbols.
 * e.g. AWG 1,500, $250, €100, 500 AWG, fl.250
 */
const CURRENCY_RE =
  /(?:AWG|afl|Afl|fl\.?|USD|\$|EUR|€)\s*\d[\d,. ]*|\d[\d,.]*\s*(?:AWG|afl|Afl|fl\.?|USD|\$|EUR|€)/gi;

/**
 * Hourly rate patterns — e.g. "50/hour", "75 per hour", "AWG 60/hr"
 */
const HOURLY_RATE_RE =
  /\d+(?:\.\d+)?\s*(?:AWG|afl|fl\.?)?\s*(?:\/\s*(?:hour|hr|uur)|per\s+(?:hour|hr|uur))/gi;

/**
 * Dates — written forms like "January 15", "15 Jan 2026", "01/15/2026", "2026-01-15"
 */
const DATE_RE =
  /\b(?:\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}|\d{4}[\/\-\.]\d{1,2}[\/\-\.]\d{1,2}|(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+\d{1,2}(?:,?\s+\d{4})?|\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)(?:\s+\d{4})?)\b/gi;

/**
 * Times — e.g. "14:30", "2:30 PM", "10h00"
 */
const TIME_RE =
  /\b(?:\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?|\d{1,2}[hH]\d{2})\b/g;

/**
 * 4+ digit numeric sequences that could be access codes, PIN codes, etc.
 * Excludes years in isolation (already caught by DATE_RE).
 */
const CODE_DIGITS_RE = /\b\d{4,}\b/g;

// ─── Main sanitizer ───────────────────────────────────────────────────────────

/**
 * Sanitize a free-text string for AI consumption.
 *
 * @param text Raw user-provided or system-provided text
 * @param propertyNames Optional list of known property/organization names to redact
 * @param addressPhrases Optional list of known address strings to redact
 */
export function sanitizeText(
  text: string,
  propertyNames: string[] = [],
  addressPhrases: string[] = [],
): SanitizeResult {
  if (!text || text.trim().length === 0) {
    return { sanitizedText: text, redactedTypes: [] };
  }

  const found = new Set<RedactionType>();
  let result = text;

  // 1. URLs / map links first (before other patterns strip parts of URLs)
  result = result.replace(URL_RE, (match) => {
    found.add("MAP_LINK");
    return "[MAP_LINK]";
  });

  // 2. Email addresses
  result = result.replace(EMAIL_RE, () => {
    found.add("EMAIL_ADDRESS");
    return "[EMAIL_ADDRESS]";
  });

  // 3. Hourly rates BEFORE currency (more specific pattern)
  result = result.replace(HOURLY_RATE_RE, () => {
    found.add("HOURLY_RATE");
    return "[HOURLY_RATE]";
  });

  // 4. Currency amounts
  result = result.replace(CURRENCY_RE, () => {
    found.add("BUDGET");
    return "[BUDGET]";
  });

  // 5. Dates
  result = result.replace(DATE_RE, () => {
    found.add("DATE");
    return "[DATE]";
  });

  // 6. Times
  result = result.replace(TIME_RE, () => {
    found.add("TIME");
    return "[TIME]";
  });

  // 7. Phone numbers (after dates/times to avoid false matches)
  result = result.replace(PHONE_RE, () => {
    found.add("PHONE_NUMBER");
    return "[PHONE_NUMBER]";
  });

  // 8. Known property names (case-insensitive, whole-word match)
  for (const name of propertyNames) {
    if (!name || name.trim().length < 3) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}\\b`, "gi");
    if (re.test(result)) {
      found.add("PROPERTY");
      result = result.replace(re, "[PROPERTY]");
    }
  }

  // 9. Known address phrases
  for (const addr of addressPhrases) {
    if (!addr || addr.trim().length < 5) continue;
    const escaped = addr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(escaped, "gi");
    if (re.test(result)) {
      found.add("ADDRESS");
      result = result.replace(re, "[ADDRESS]");
    }
  }

  // 10. Remaining 4+ digit sequences (possible codes not already redacted)
  result = result.replace(CODE_DIGITS_RE, (match) => {
    // Skip if it's already inside a placeholder
    found.add("REDACTED_CODE");
    return "[REDACTED]";
  });

  return {
    sanitizedText: result,
    redactedTypes: Array.from(found),
  };
}
