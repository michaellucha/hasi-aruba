/**
 * The Hasi fee entry of a confirmed Hasi Public job: at most one per job (Hasi Check, autonomy round,
 * nice-to-have 8). A job that was completed, marked done again and confirmed again (the provider's complete
 * has no status guard) must not get a second `hasi_fee` entry in the provider's fee settlement.
 *
 * Used by every path that records it (the customer's confirmation, the admin's confirm, the admin's chat
 * approval). The amount and the row are exactly what the caller recorded before; only a repeat is skipped.
 */
import { and, eq, sql } from "drizzle-orm";
import { db, providerFeeEntriesTable } from "@workspace/db";
import { generateId } from "./tokens";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Records the job's Hasi fee inside the caller's transaction unless the job already has one. True when recorded. */
export async function recordPublicHasiFee(tx: Tx, v: { providerId: string; jobId: string; amountAwg: number; description: string }): Promise<boolean> {
  // Serialises two confirmations of the same job (whatever path), so the check below cannot race.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`hasi-fee:job:${v.jobId}`}))`);
  const [existing] = await tx.select({ id: providerFeeEntriesTable.id }).from(providerFeeEntriesTable)
    .where(and(eq(providerFeeEntriesTable.jobId, v.jobId), eq(providerFeeEntriesTable.entryType, "hasi_fee"))).limit(1);
  if (existing) return false;
  await tx.insert(providerFeeEntriesTable).values({
    id: generateId(), providerId: v.providerId, jobId: v.jobId,
    entryType: "hasi_fee", amountAwg: v.amountAwg, isBilled: false, description: v.description,
  });
  return true;
}
