/**
 * A provider's consent to night dispatch calls (plan §11.0: "asked once, on WhatsApp or in the profile").
 * Stored as provider_profiles.night_calls_at (null = no night calls). Set by the provider on WhatsApp
 * ("night calls on / off"), through the provider API (PUT /api/provider/direct/night-calls), or by a Hasi
 * admin who recorded the provider's answer (PATCH /api/admin/direct/providers/:id/night-calls). Every change
 * is audited. Night calls reach only the provider's verified WhatsApp number.
 */
import { eq } from "drizzle-orm";
import { db, providerProfilesTable } from "@workspace/db";
import { logAudit } from "./audit";
import { whatsappVerified } from "./providerWhatsapp";

export async function setNightCalls(providerId: string, enabled: boolean, by: { actor: string; actorRole: "provider" | "admin"; channel: "portal" | "whatsapp" | "admin" }): Promise<{ nightCalls: boolean; numberVerified: boolean } | null> {
  const [p] = await db.update(providerProfilesTable)
    .set({ nightCallsAt: enabled ? new Date() : null })
    .where(eq(providerProfilesTable.id, providerId))
    .returning({ whatsapp: providerProfilesTable.whatsapp, verified: providerProfilesTable.whatsappVerifiedNumber });
  if (!p) return null;
  await logAudit({
    actor: by.actor, actorRole: by.actorRole, action: enabled ? "night_calls_on" : "night_calls_off", entityType: "provider", entityId: providerId,
    description: `Night dispatch calls turned ${enabled ? "on" : "off"} (${by.channel})`,
  });
  return { nightCalls: enabled, numberVerified: whatsappVerified({ whatsapp: p.whatsapp, whatsappVerifiedNumber: p.verified }) };
}
