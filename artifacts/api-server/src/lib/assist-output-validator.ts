/**
 * Validates AI-generated output before returning it to the client.
 *
 * Rejects any response that contains email addresses, phone numbers, URLs,
 * bank-account patterns, currency values, HTML, or script content — ensuring
 * the AI did not echo back or hallucinate sensitive protected values.
 */

const REJECT_PATTERNS: Array<{ name: string; re: RegExp }> = [
  // Email addresses
  { name: "email", re: /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/ },
  // URLs
  { name: "url", re: /https?:\/\/[^\s"'<>]+/ },
  // Phone-like digit groups (7+ digits with optional separators)
  { name: "phone", re: /\+?\d[\d\s\-().]{6,}\d/ },
  // IBAN / bank account patterns
  { name: "iban", re: /\b[A-Z]{2}\d{2}[A-Z0-9]{4,30}\b/ },
  // Currency amounts
  { name: "currency", re: /(?:AWG|afl|Afl|fl\.?|USD|\$|EUR|€)\s*\d|(?<!\w)\d[\d,.]*\s*(?:AWG|afl|Afl|fl\.?|USD|\$|EUR|€)/ },
  // HTML tags
  { name: "html", re: /<\/?[a-zA-Z][^>]{0,200}>/ },
  // Script injection
  { name: "script", re: /javascript:|<script/i },
];

export interface ValidationResult {
  ok: boolean;
  /** Which pattern triggered rejection (only set when ok === false) */
  rejectedBy?: string;
}

/**
 * Validates a plain free-text string (e.g. user-edited final approved text)
 * against the same PII/sensitive-data rejection patterns used for AI output.
 */
export function validatePlainText(text: string): ValidationResult {
  for (const { name, re } of REJECT_PATTERNS) {
    if (re.test(text)) {
      return { ok: false, rejectedBy: name };
    }
  }
  return { ok: true };
}

/**
 * Recursively walks all string values in `obj` and checks them against
 * the rejection patterns.
 */
export function validateAssistOutput(obj: unknown): ValidationResult {
  const strings = extractStrings(obj);
  for (const str of strings) {
    for (const { name, re } of REJECT_PATTERNS) {
      if (re.test(str)) {
        return { ok: false, rejectedBy: name };
      }
    }
  }
  return { ok: true };
}

function extractStrings(obj: unknown, out: string[] = []): string[] {
  if (typeof obj === "string") {
    out.push(obj);
  } else if (Array.isArray(obj)) {
    for (const item of obj) extractStrings(item, out);
  } else if (obj !== null && typeof obj === "object") {
    for (const val of Object.values(obj as Record<string, unknown>)) {
      extractStrings(val, out);
    }
  }
  return out;
}
