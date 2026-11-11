/**
 * Screening answers submitted with a provider application.
 *
 * The questions live in the web app (src/lib/provider-application.ts). The server
 * stores whatever short option codes it is given, but only after forcing them into
 * a small, safe shape: a flat object of option codes, lists of option codes, and
 * one free-text note.
 */

const KEY_RE = /^[a-zA-Z][a-zA-Z0-9]{0,29}$/;
const CODE_RE = /^[a-zA-Z0-9_+-]{1,30}$/;
const MAX_KEYS = 20;
const MAX_LIST = 12;
const MAX_NOTE = 600;

export type ApplicationAnswers = Record<string, string | string[]>;

/** Returns a JSON string ready to store, or null when nothing usable was sent. */
export function serializeApplicationAnswers(input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;

  const out: ApplicationAnswers = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_KEYS) break;
    if (!KEY_RE.test(key)) continue;

    if (key === "notes") {
      if (typeof value === "string" && value.trim()) out.notes = value.trim().slice(0, MAX_NOTE);
      continue;
    }
    if (typeof value === "string") {
      if (CODE_RE.test(value)) out[key] = value;
      continue;
    }
    if (Array.isArray(value)) {
      const codes = [...new Set(value.filter((v): v is string => typeof v === "string" && CODE_RE.test(v)))].slice(0, MAX_LIST);
      if (codes.length) out[key] = codes;
    }
  }

  return Object.keys(out).length ? JSON.stringify(out) : null;
}
