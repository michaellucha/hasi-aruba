/**
 * Lucha staff on the Hasi WhatsApp number: proof of the number (contract S6, PUT /staff description).
 *
 * Lucha lists its staff with their phones (PUT /api/v1/org/staff), but a listed number proves nothing:
 * it gets nothing staff-related on WhatsApp until its owner proves it. Lucha asks Hasi for a one-time
 * code (POST /staff/{luchaUserId}/whatsapp-code, valid 30 minutes) and shows it in Lucha Portal; the
 * person sends "Hasi: staff CODE" from that phone. Meta proves the sender, so the number is trusted only
 * when a message from it carried a valid code: `org_staff_members.phone_verified_at` is set. A changed
 * phone (PUT /staff) clears it; a person missing from the list is deleted. Same pattern as provider
 * verification (lib/providerWhatsapp.ts): the code is kept only as a hash (secure_tokens).
 *
 * The code is derived from the request's Idempotency-Key (HMAC with the server secret), so a retried
 * request answers the same code without Hasi storing the code itself anywhere (the idempotency store
 * keeps no copy of this answer: see `res.locals.orgIdempotencyNoStore`).
 */
import crypto from "node:crypto";
import { and, eq, isNotNull } from "drizzle-orm";
import { db, pool, directClientOrganizationsTable, orgStaffMembersTable, platformSettingsTable, secureTokensTable, type OrgStaffMember } from "@workspace/db";
import { consumeToken, createToken } from "./customerPhone";
import { logAudit } from "./audit";
import { normalizeWaId } from "./whatsapp/config";

const STAFF_VERIFY = "org_staff_wa_verify";
export const STAFF_CODE_MINUTES = 30;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** The text the person sends from their phone. */
export const staffSendText = (code: string) => `Hasi: staff ${code}`;

/** The server secret the codes are derived from; null when none is set (codes are then refused). */
export function staffCodeSecret(): string | null {
  return process.env["SESSION_SECRET"] || process.env["JWT_SECRET"] || null;
}

/** No server secret is configured: staff codes are neither issued nor accepted (never a fixed fallback). */
export class StaffCodeUnavailableError extends Error {
  constructor() { super("Staff WhatsApp codes are unavailable: no server secret is configured."); }
}

function derivedCode(orgId: string, staffRowId: string, requestKey: string): string {
  const secret = staffCodeSecret();
  if (!secret) throw new StaffCodeUnavailableError();
  const bytes = crypto.createHmac("sha256", secret).update(`org-staff-wa:${orgId}:${staffRowId}:${requestKey}`).digest();
  return Array.from(bytes.subarray(0, 8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

/**
 * A code for a listed staff member (null when not on the list). The same request key gives the same
 * code and expiry; a new key gives a new code and the older ones stop working.
 */
export async function issueStaffWhatsappCode(orgId: string, luchaUserId: string, requestKey: string): Promise<{ code: string; expiresAt: Date; staff: OrgStaffMember } | null> {
  if (!staffCodeSecret()) throw new StaffCodeUnavailableError();
  const [s] = await db.select().from(orgStaffMembersTable)
    .where(and(eq(orgStaffMembersTable.orgId, orgId), eq(orgStaffMembersTable.luchaUserId, luchaUserId))).limit(1);
  if (!s) return null;
  const code = derivedCode(orgId, s.id, requestKey);
  const [seen] = await db.select({ expiresAt: secureTokensTable.expiresAt }).from(secureTokensTable)
    .where(and(eq(secureTokensTable.token, sha(`${STAFF_VERIFY}:${code}`)), eq(secureTokensTable.entityId, s.id))).limit(1);
  if (seen?.expiresAt) return { code, expiresAt: seen.expiresAt, staff: s };
  await createToken(STAFF_VERIFY, s.id, code, STAFF_CODE_MINUTES);
  const [row] = await db.select({ expiresAt: secureTokensTable.expiresAt }).from(secureTokensTable)
    .where(eq(secureTokensTable.token, sha(`${STAFF_VERIFY}:${code}`))).limit(1);
  return { code, expiresAt: row?.expiresAt ?? new Date(Date.now() + STAFF_CODE_MINUTES * 60_000), staff: s };
}

/** wa.me link with the text filled in, when Hasi's WhatsApp number is set in the admin settings. */
export async function staffCodeWaLink(code: string): Promise<string | null> {
  const [s] = await db.select({ n: platformSettingsTable.hasiWhatsappNumber }).from(platformSettingsTable)
    .where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => []);
  const digits = String(s?.n ?? "").replace(/\D/g, "");
  return digits && digits !== "2975000000" ? `https://wa.me/${digits}?text=${encodeURIComponent(staffSendText(code))}` : null;
}

export type StaffVerifyResult = "verified" | "bad_code" | "number_mismatch" | "unavailable";

/** Audit rows keep only the last 4 digits of a WhatsApp number (they outlive the number in Hasi). */
const waTail = (waId: string) => `whatsapp:…${waId.slice(-4)}`;

/**
 * "Hasi: staff CODE" arrived from `rawWaId` (taken from the message Meta delivered, never from
 * anything typed). The code is used once; the number must be the phone Lucha lists for that person.
 */
export async function verifyStaffWhatsapp(code: string, rawWaId: string): Promise<{ result: StaffVerifyResult; staff?: OrgStaffMember }> {
  const waId = normalizeWaId(rawWaId);
  // Same rule as issuing: without a configured server secret no code counts (nothing is consumed).
  if (!staffCodeSecret()) return { result: "unavailable" };
  const staffRowId = await consumeToken(STAFF_VERIFY, code.trim().toUpperCase());
  if (!staffRowId) return { result: "bad_code" };
  const [s] = await db.select().from(orgStaffMembersTable).where(eq(orgStaffMembersTable.id, staffRowId)).limit(1);
  if (!s) return { result: "bad_code" };
  if (normalizeWaId(s.phone) !== waId) {
    await logAudit({
      actor: waTail(waId), actorRole: "org_staff", action: "org_staff_whatsapp_mismatch", entityType: "org_staff_member",
      entityId: s.id, description: `A staff code for ${s.luchaUserId} was sent from another number (…${waId.slice(-4)}); not verified`,
    }).catch(() => {});
    return { result: "number_mismatch" };
  }
  const [done] = await db.update(orgStaffMembersTable).set({ phoneVerifiedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(orgStaffMembersTable.id, s.id), eq(orgStaffMembersTable.phone, s.phone))).returning();
  if (!done) return { result: "bad_code" };
  await logAudit({
    actor: waTail(waId), actorRole: "org_staff", action: "org_staff_whatsapp_verified", entityType: "org_staff_member",
    entityId: s.id, description: `Lucha staff ${s.luchaUserId}: WhatsApp number …${waId.slice(-4)} verified by a code sent from it`,
  }).catch(() => {});
  return { result: "verified", staff: done };
}

/** Listed staff whose proven phone is this WhatsApp number (organizations that are active). */
export async function verifiedStaffForWa(rawWaId: string): Promise<OrgStaffMember[]> {
  const waId = normalizeWaId(rawWaId);
  if (!/^\d{6,20}$/.test(waId)) return [];
  const rows = await db.select({ s: orgStaffMembersTable }).from(orgStaffMembersTable)
    .innerJoin(directClientOrganizationsTable, eq(directClientOrganizationsTable.id, orgStaffMembersTable.orgId))
    .where(and(isNotNull(orgStaffMembersTable.phoneVerifiedAt), eq(directClientOrganizationsTable.isActive, true),
      eq(orgStaffMembersTable.phone, `+${waId}`)));
  return rows.map((r) => r.s).filter((s) => normalizeWaId(s.phone) === waId);
}

/** For the front door: does this number belong to a verified Lucha staff member? Never throws. */
export async function isVerifiedStaffNumber(rawWaId: string): Promise<boolean> {
  try { return (await verifiedStaffForWa(rawWaId)).length > 0; } catch { return false; }
}

/** The staff member's WhatsApp number (digits) when proven; null otherwise. */
export function verifiedWaIdOf(s: OrgStaffMember): string | null {
  return s.phoneVerifiedAt ? normalizeWaId(s.phone) : null;
}

/** The 24-hour window for this number (wa_contacts.last_inbound_at, set by every inbound message). */
export async function lastInboundAt(waId: string): Promise<Date | null> {
  const r = await pool.query("SELECT last_inbound_at FROM wa_contacts WHERE wa_id = $1", [waId]).catch(() => ({ rows: [] as { last_inbound_at: string | null }[] }));
  const v = (r.rows[0] as { last_inbound_at: string | null } | undefined)?.last_inbound_at;
  return v ? new Date(v) : null;
}
