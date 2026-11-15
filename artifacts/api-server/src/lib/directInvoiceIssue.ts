/**
 * Issuing Hasi Direct invoices: numbers and the provider details printed on them.
 *
 * Numbers: one counter per provider (invoice_sequence row id = provider id), used by both the
 * provider's and the admin's finalize. Admin finalize used a 'global' counter with the provider's
 * prefix, so the two could hand out the same number; numbers already used by this provider are
 * skipped, which also steps over any number the old global counter issued.
 *
 * Details: the provider's invoice template (legal ids, address, bank, logo…) is saved on the
 * invoice when it is issued, and a later PDF regeneration uses that copy, so an issued invoice
 * never changes because the provider edited their template afterwards.
 */
import { sql } from "drizzle-orm";
import type { db as Db } from "@workspace/db";

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0];

/** The next free invoice number for this provider, e.g. "INV-0042". Call inside a transaction. */
export async function allocateDirectInvoiceNumber(tx: Tx, providerId: string, prefix: string): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const locked = await tx.execute(
      sql`INSERT INTO invoice_sequence (id, last_number) VALUES (${providerId}, 1)
          ON CONFLICT (id) DO UPDATE SET last_number = invoice_sequence.last_number + 1
          RETURNING last_number`,
    );
    const n = (locked.rows[0] as { last_number: number }).last_number;
    const number = `${prefix}-${String(n).padStart(4, "0")}`;
    const taken = await tx.execute(
      sql`SELECT 1 FROM direct_invoices WHERE provider_id = ${providerId} AND invoice_number = ${number} LIMIT 1`,
    );
    if (taken.rows.length === 0) return number;
  }
  throw new Error("No free invoice number found");
}

/** Template fields that appear on an issued invoice. */
const ISSUED_FIELDS = [
  "legalName", "kvkNumber", "persoonsnummer", "invoiceEmail", "invoicePhone", "accountHolderName", "bankName",
  "bankAccountNumber", "defaultCurrency", "logoUrl", "businessAddress", "taxNumber", "taxApplicable", "taxPercentage",
  "taxDescription", "invoiceColor", "invoicePrefix", "paymentInstructions", "invoiceNotes",
] as const;

/** JSON copy of the template's invoice details, saved on the invoice when it is issued. */
export function issuedDetailsSnapshot(template: Record<string, unknown> | null | undefined): string | null {
  if (!template) return null;
  const out: Record<string, unknown> = {};
  for (const k of ISSUED_FIELDS) out[k] = template[k] ?? null;
  return JSON.stringify(out);
}

/**
 * The template to print an already-issued invoice with: the copy saved at issue time when there is
 * one (invoices issued before this change have none and keep using the current template).
 */
export function templateForIssuedInvoice<T extends Record<string, unknown>>(snapshotJson: string | null | undefined, current: T | undefined): T | undefined {
  if (!snapshotJson) return current;
  try {
    const saved = JSON.parse(snapshotJson) as Record<string, unknown>;
    return { ...(current ?? {}), ...saved } as T;
  } catch {
    return current;
  }
}
