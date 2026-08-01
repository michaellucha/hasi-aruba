export interface SavedRequest {
  requestNumber: string;
  statusToken: string;
  submittedAt: string; // ISO string
}

const STORAGE_KEY = 'hasi_requests';
const MAX_ENTRIES = 10;

/** Read saved requests from localStorage (newest first). Safe — never throws. */
export function getSavedRequests(): SavedRequest[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as SavedRequest[];
  } catch {
    return [];
  }
}

/**
 * Prepend a request to localStorage history.
 * Deduplicates by requestNumber, caps at MAX_ENTRIES. Safe — never throws.
 */
export function saveRequest(req: SavedRequest): void {
  try {
    const existing = getSavedRequests().filter(
      (r) => r.requestNumber !== req.requestNumber
    );
    const updated = [req, ...existing].slice(0, MAX_ENTRIES);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // localStorage may be unavailable (private browsing restrictions, etc.)
  }
}
