export const PROVIDER_DIRECT_INVOICE_REGEN_STATUSES = [
  "finalized",
  "downloaded",
  "provider_marked_sent",
] as const;

export const ADMIN_DIRECT_INVOICE_REGEN_STATUSES = [
  ...PROVIDER_DIRECT_INVOICE_REGEN_STATUSES,
  "paid",
] as const;

type StoredInvoiceFinancials = {
  subtotal: number | null;
  taxAmount: number | null;
  totalAmount: number | null;
};

/**
 * A regenerated document must reflect the financial record that was already
 * issued. Job descriptions, photos, or template branding can be refreshed, but
 * regeneration is not an accounting recalculation.
 */
export function getStoredInvoiceFinancials(invoice: StoredInvoiceFinancials) {
  const taxAmount = invoice.taxAmount ?? 0;
  const subtotal = invoice.subtotal ?? Math.max(0, (invoice.totalAmount ?? 0) - taxAmount);
  const totalAmount = invoice.totalAmount ?? subtotal + taxAmount;

  return { subtotal, taxAmount, totalAmount };
}

/**
 * A missing token means proof access is absent or has been revoked. In either
 * case regenerated PDFs must omit the link instead of manufacturing a new one.
 */
export function getActiveProofPageUrl(
  baseUrl: string,
  kind: "assignment" | "invoice",
  token: string | null | undefined,
): string | undefined {
  if (!token) return undefined;
  return kind === "invoice"
    ? `${baseUrl}/proof/invoice/${token}`
    : `${baseUrl}/proof/${token}`;
}

export const REGENERATION_MEDIA_TIMEOUT_MS = 8_000;
export const REGENERATION_UPLOAD_TIMEOUT_MS = 20_000;
export const REGENERATION_SOURCE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const REGENERATION_IMAGE_MAX_PIXELS = 16_000_000;
export const ADMIN_INVOICE_FINALIZATION_MAX_DURATION_MS = 10 * 60 * 1_000;
export const ADMIN_INVOICE_FINALIZATION_STALE_MS = 15 * 60 * 1_000;

/**
 * A finalization that has no active completion after this window was likely
 * interrupted by a process restart or infrastructure failure. It is safe to
 * return it to draft because the financial commit only happens after both PDFs
 * have been stored and the invoice status is atomically transitioned.
 */
export function isAdminInvoiceFinalizationStale(
  startedAt: Date | null | undefined,
  now = Date.now(),
): boolean {
  return !startedAt || now - startedAt.getTime() >= ADMIN_INVOICE_FINALIZATION_STALE_MS;
}

const regeneratingInvoiceIds = new Set<string>();

/**
 * Only one document refresh per invoice can run in this API process at a time.
 * Duplicate clicks must fail fast instead of doubling the memory and media work.
 */
export function startInvoiceRegeneration(invoiceId: string): boolean {
  if (regeneratingInvoiceIds.has(invoiceId)) return false;
  regeneratingInvoiceIds.add(invoiceId);
  return true;
}

export function finishInvoiceRegeneration(invoiceId: string): void {
  regeneratingInvoiceIds.delete(invoiceId);
}

/**
 * Object storage and image processing are external/expensive operations. A
 * timeout lets the request fail cleanly rather than leaving the admin API tied
 * up indefinitely when one media object is unavailable.
 */
export async function withRegenerationTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  operationName: string,
  cancel?: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          cancel?.();
          reject(new Error(`${operationName} timed out`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Bound the number of jobs processed in parallel so a large invoice cannot
 * load every original image into memory at once.
 */
export async function mapWithRegenerationConcurrency<T, U>(
  values: readonly T[],
  concurrency: number,
  mapper: (value: T) => Promise<U>,
): Promise<U[]> {
  const results = new Array<U>(values.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), values.length);

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < values.length) {
      const currentIndex = nextIndex++;
      results[currentIndex] = await mapper(values[currentIndex]);
    }
  }));

  return results;
}