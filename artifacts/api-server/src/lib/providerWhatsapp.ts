/**
 * A provider's WhatsApp number, proven. The number on a provider's profile is typed by the
 * provider; on its own it proves nothing. A provider proves it by getting a one-time code in the
 * provider portal (signed in: proves the account) and sending it from WhatsApp (Meta proves the
 * sender: proves the number). Same pattern as customers connecting a number (customerPhone.ts).
 *
 * Enforcement is a switch (PROVIDER_WHATSAPP_VERIFICATION_REQUIRED=true): off, any message from
 * the profile's number acts as the provider, as before; on, only a verified number does.
 */
import { pool } from "@workspace/db";
import { consumeToken, createToken, readableCode } from "./customerPhone";
import { logAudit } from "./audit";
import { normalizeWaId } from "./whatsapp/config";

const VERIFY = "provider_wa_verify";
const VERIFY_MINUTES = 15;

/**
 * Michael, 18 Nov 2026: "Make the WhatsApp mandatory for Hasi providers". The provider portal asks every
 * provider to connect (verify) their WhatsApp before they can work in it; connecting also turns job
 * alerts on. On unless PROVIDER_WHATSAPP_REQUIRED=false.
 */
export function providerWhatsappRequired(): boolean {
  return process.env["PROVIDER_WHATSAPP_REQUIRED"] !== "false";
}

export function providerWhatsappVerificationRequired(): boolean {
  return process.env["PROVIDER_WHATSAPP_VERIFICATION_REQUIRED"] === "true";
}

/** Digits of a typed number as WhatsApp sends them (297 added to 7-digit Aruban numbers). */
export function waDigits(typed: string | null | undefined): string {
  const d = (typed ?? "").replace(/\D/g, "");
  return d.length === 7 ? `297${d}` : d;
}

export async function createProviderVerifyCode(providerId: string): Promise<string> {
  const code = readableCode();
  await createToken(VERIFY, providerId, code, VERIFY_MINUTES);
  return code;
}

export type VerifyResult = "verified" | "already" | "bad_code" | "number_mismatch" | "number_in_use";

/**
 * Verify the number a code was sent from. `waId` must come from an inbound WhatsApp message. The code is
 * only shown in the provider's signed-in portal, so whoever sends it does so for that account; the sender's
 * number becomes the profile's WhatsApp. No other provider may hold it.
 */
export async function verifyProviderWhatsapp(code: string, rawWaId: string): Promise<{ result: VerifyResult; providerId?: string }> {
  const waId = normalizeWaId(rawWaId);
  const providerId = await consumeToken(VERIFY, code.trim().toUpperCase());
  if (!providerId) return { result: "bad_code" };
  const p = (await pool.query("SELECT whatsapp, whatsapp_verified_number FROM provider_profiles WHERE id = $1", [providerId])).rows[0] as
    { whatsapp: string | null; whatsapp_verified_number: string | null } | undefined;
  if (!p) return { result: "bad_code" };
  if (p.whatsapp_verified_number === waId && waDigits(p.whatsapp) === waId) return { result: "already", providerId };
  // Only a provider who still has this number on their profile holds it.
  const other = await pool.query(
    `SELECT 1 FROM provider_profiles WHERE whatsapp_verified_number = $1 AND id <> $2
       AND regexp_replace(coalesce(whatsapp, ''), '\\D', '', 'g') IN ($1, substr($1, 4)) LIMIT 1`, [waId, providerId]);
  if ((other.rowCount ?? 0) > 0) return { result: "number_in_use", providerId };
  // The sender's number becomes the profile's WhatsApp (18 Nov: one step, no typed number to get wrong).
  const shown = waId.startsWith("297") && waId.length === 10 ? `+297 ${waId.slice(3, 6)} ${waId.slice(6)}` : `+${waId}`;
  await pool.query(
    "UPDATE provider_profiles SET whatsapp = $3, whatsapp_verified_number = $2, whatsapp_verified_at = now(), updated_at = now() WHERE id = $1",
    [providerId, waId, waDigits(p.whatsapp) === waId ? p.whatsapp : shown]);
  await logAudit({
    actor: `whatsapp:${waId}`, actorRole: "provider", action: "provider_whatsapp_verified", entityType: "provider",
    entityId: providerId, description: `WhatsApp number …${waId.slice(-4)} verified by a code sent from it`,
  }).catch(() => {});
  return { result: "verified", providerId };
}

/** True when the provider's profile number is the one they verified. */
export function whatsappVerified(p: { whatsapp?: string | null; whatsappVerifiedNumber?: string | null }): boolean {
  return !!p.whatsappVerifiedNumber && waDigits(p.whatsapp) === p.whatsappVerifiedNumber;
}
