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