/**
 * Client-side sanitization hook for Hasi Assist.
 *
 * Provides an immediate UX preview of which fields will be redacted before the
 * server's authoritative sanitization runs.  The server re-sanitizes the text
 * independently — this hook is for display only.
 */

export type ProtectedFieldType =
  | 'map_link'
  | 'phone'
  | 'email'
  | 'currency'
  | 'date'
  | 'number_sequence';

export interface ProtectedField {
  type: ProtectedFieldType;
  /** Value shown to the user (partially masked). */
  masked: string;
  /** Original value — kept client-side only, never sent to AI. */
  original: string;
}

export interface SanitizeResult {
  sanitizedText: string;
  protectedFields: ProtectedField[];
  mapLinks: string[];
}

// ─── Regex patterns ──────────────────────────────────────────────────────────

const MAP_LINK_RE =
  /https?:\/\/(?:maps\.google\.com|goo\.gl\/maps|maps\.apple\.com|waze\.com|maps\.me|here\.com|bing\.com\/maps)[^\s"'<>]*/gi;

const URL_RE = /https?:\/\/[^\s"'<>]+/gi;

const EMAIL_RE = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;

const PHONE_RE =
  /(?:\+?\d[\d\s\-().]{6,}\d)/g;

const CURRENCY_RE =
  /(?:AWG|USD|EUR|AED|ANG|NAf\.?|Afl\.?|\$|€|£)\s*\d[\d,.]*/gi;

// dd/mm/yyyy, mm/dd/yyyy, yyyy-mm-dd, "Jan 5", "5 January 2025", etc.
const DATE_RE =
  /\b(?:\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*(?:,?\s+\d{4})?)\b/gi;

// 4+ consecutive digits not already captured
const NUMBER_SEQ_RE = /\b\d{4,}\b/g;

// ─── Masking helpers ─────────────────────────────────────────────────────────

function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}/…`;
  } catch {
    return url.slice(0, 30) + '…';
  }
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length >= 4) {
    return phone.replace(/.(?=.{4})/g, (c) => (/\d/.test(c) ? '•' : c));
  }
  return '••••';
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  const maskedLocal = local.length <= 2 ? '••' : local[0] + '•'.repeat(local.length - 1);
  return `${maskedLocal}@${domain}`;
}

function maskValue(value: string, type: ProtectedFieldType): string {
  switch (type) {
    case 'map_link':
      return maskUrl(value);
    case 'email':
      return maskEmail(value);
    case 'phone':
      return maskPhone(value);
    case 'currency':
      return value.replace(/\d/g, '•');
    case 'date':
      return value.replace(/\d/g, '•');
    case 'number_sequence':
      return value.replace(/\d/g, '•');
    default:
      return '••••';
  }
}

// ─── Main sanitize function ──────────────────────────────────────────────────

export function sanitizeText(text: string): SanitizeResult {
  const protectedFields: ProtectedField[] = [];
  const mapLinks: string[] = [];
  let sanitized = text;

  // Track replaced ranges to avoid double-replacing. We do multiple passes
  // and replace with placeholder tokens, then sub in the redaction labels.

  const replacements: Array<{ original: string; placeholder: string; type: ProtectedFieldType }> =
    [];

  let counter = 0;
  const token = (type: ProtectedFieldType) => `[HASI_${type.toUpperCase()}_${counter++}]`;

  // 1. Map links (subset of URLs — extract before generic URL pass)
  const mapMatches = text.match(MAP_LINK_RE) ?? [];
  for (const match of mapMatches) {
    if (!mapLinks.includes(match)) mapLinks.push(match);
    const t = token('map_link');
    replacements.push({ original: match, placeholder: t, type: 'map_link' });
    protectedFields.push({ type: 'map_link', masked: maskValue(match, 'map_link'), original: match });
  }

  // 2. Other URLs (non-map)
  const urlText = replacements.reduce(
    (s, r) => s.split(r.original).join(r.placeholder),
    text,
  );
  const urlMatches = urlText.match(URL_RE) ?? [];
  for (const match of urlMatches) {
    if (/HASI_MAP_LINK/.test(match)) continue; // already handled
    if (!replacements.find((r) => r.original === match)) {
      const t = token('map_link'); // treat all remaining URLs as potential map links
      replacements.push({ original: match, placeholder: t, type: 'map_link' });
      if (!mapLinks.includes(match)) mapLinks.push(match);
      protectedFields.push({ type: 'map_link', masked: maskValue(match, 'map_link'), original: match });
    }
  }

  // 3. Emails
  const emailMatches = text.match(EMAIL_RE) ?? [];
  for (const match of emailMatches) {
    if (!replacements.find((r) => r.original === match)) {
      const t = token('email');
      replacements.push({ original: match, placeholder: t, type: 'email' });
      protectedFields.push({ type: 'email', masked: maskValue(match, 'email'), original: match });
    }
  }

  // 4. Phones
  const phoneMatches = text.match(PHONE_RE) ?? [];
  for (const match of phoneMatches) {
    const digits = match.replace(/\D/g, '');
    if (digits.length < 7) continue; // too short to be a phone
    if (!replacements.find((r) => r.original === match)) {
      const t = token('phone');
      replacements.push({ original: match, placeholder: t, type: 'phone' });
      protectedFields.push({ type: 'phone', masked: maskValue(match, 'phone'), original: match });
    }
  }

  // 5. Currency amounts
  const currencyMatches = text.match(CURRENCY_RE) ?? [];
  for (const match of currencyMatches) {
    if (!replacements.find((r) => r.original === match)) {
      const t = token('currency');
      replacements.push({ original: match, placeholder: t, type: 'currency' });
      protectedFields.push({
        type: 'currency',
        masked: maskValue(match, 'currency'),
        original: match,
      });
    }
  }

  // 6. Dates
  const dateMatches = text.match(DATE_RE) ?? [];
  for (const match of dateMatches) {
    if (!replacements.find((r) => r.original === match)) {
      const t = token('date');
      replacements.push({ original: match, placeholder: t, type: 'date' });
      protectedFields.push({ type: 'date', masked: maskValue(match, 'date'), original: match });
    }
  }

  // 7. 4+ digit number sequences (after everything else)
  const numbersText = replacements.reduce(
    (s, r) => s.split(r.original).join(r.placeholder),
    text,
  );
  const numMatches = numbersText.match(NUMBER_SEQ_RE) ?? [];
  for (const match of numMatches) {
    if (/HASI_/.test(match)) continue;
    if (!replacements.find((r) => r.original === match)) {
      const t = token('number_sequence');
      replacements.push({ original: match, placeholder: t, type: 'number_sequence' });
      protectedFields.push({
        type: 'number_sequence',
        masked: maskValue(match, 'number_sequence'),
        original: match,
      });
    }
  }

  // Apply all replacements to get sanitized text (replace originals with type labels)
  sanitized = text;
  for (const r of replacements) {
    const label = `[${r.type.toUpperCase().replace(/_/g, ' ')}]`;
    // Replace all occurrences of this value
    sanitized = sanitized.split(r.original).join(label);
  }

  return { sanitizedText: sanitized, protectedFields, mapLinks };
}

// ─── Property name matcher ───────────────────────────────────────────────────

/**
 * Returns the best matching property name from `candidates` given the pasted
 * text, or null if no reasonable match is found.  Uses a simple word-overlap
 * heuristic — good enough for UX suggestion (not authoritative).
 */
export function findPropertyMatch(
  text: string,
  candidates: string[],
): string | null {
  if (!candidates.length) return null;
  const lower = text.toLowerCase();

  let best: { name: string; score: number } | null = null;
  for (const name of candidates) {
    const words = name
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    if (!words.length) continue;
    const matches = words.filter((w) => lower.includes(w));
    const score = matches.length / words.length;
    if (score >= 0.5 && (!best || score > best.score)) {
      best = { name, score };
    }
  }
  return best ? best.name : null;
}
