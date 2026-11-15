import crypto from "node:crypto";
import { pool } from "@workspace/db";
import { normalizeWaId } from "../config";
import { asLang, type Lang } from "./messages";

export type BotState = {
  flow?: string;
  step?: string;
  data?: Record<string, unknown>;
  /** True once the person picked a language (kept across flows). */
  langSet?: boolean;
};

export type Contact = {
  waId: string;
  profileName: string | null;
  language: Lang;
  providerId: string | null;
  providerAlertsOptIn: Date | null;
  state: BotState;
  activeConversationId: string | null;
  lastInboundAt: Date | null;
};

function rowToContact(r: Record<string, unknown>): Contact {
  return {
    waId: r["wa_id"] as string,
    profileName: (r["profile_name"] as string | null) ?? null,
    language: asLang(r["language"]),
    providerId: (r["provider_id"] as string | null) ?? null,
    providerAlertsOptIn: r["provider_alerts_opt_in"] ? new Date(r["provider_alerts_opt_in"] as string) : null,
    state: (r["state"] as BotState) ?? {},
    activeConversationId: (r["active_conversation_id"] as string | null) ?? null,
    lastInboundAt: r["last_inbound_at"] ? new Date(r["last_inbound_at"] as string) : null,
  };
}

/** Find a provider whose profile WhatsApp number is this number (digits compared, 297 added to local numbers). */
export async function findProviderByWaId(waId: string): Promise<string | null> {
  const local = waId.startsWith("297") ? waId.slice(3) : waId;
  // With verification required (PROVIDER_WHATSAPP_VERIFICATION_REQUIRED), only a number the
  // provider proved by sending a code from it acts as that provider (lib/providerWhatsapp.ts).
  const verifiedOnly = process.env["PROVIDER_WHATSAPP_VERIFICATION_REQUIRED"] === "true";
  const r = await pool.query(
    `SELECT id FROM provider_profiles
     WHERE whatsapp IS NOT NULL
       AND regexp_replace(whatsapp, '\\D', '', 'g') IN ($1, $2)
       AND ($3::boolean = false OR whatsapp_verified_number = $1)
     ORDER BY (whatsapp_verified_number = $1) DESC NULLS LAST, (status = 'active') DESC, updated_at DESC
     LIMIT 1`,
    [waId, local, verifiedOnly],
  );
  return (r.rows[0]?.id as string | undefined) ?? null;
}

/** Record an inbound message: create or refresh the contact and link a provider when the number matches. */
export async function touchInbound(rawWaId: string, profileName: string | null): Promise<Contact> {
  const waId = normalizeWaId(rawWaId);
  const r = await pool.query(
    `INSERT INTO wa_contacts (wa_id, profile_name, last_inbound_at)
     VALUES ($1, $2, now())
     ON CONFLICT (wa_id) DO UPDATE SET
       profile_name = COALESCE(EXCLUDED.profile_name, wa_contacts.profile_name),
       last_inbound_at = now(), updated_at = now()
     RETURNING *`,
    [waId, profileName],
  );
  let c = rowToContact(r.rows[0]);
  // A provider link holds only while the provider's profile still has this number.
  if (c.providerId && !(await providerStillLinked(c.providerId, waId))) {
    await pool.query("UPDATE wa_contacts SET provider_id = NULL, provider_alerts_opt_in = NULL, updated_at = now() WHERE wa_id = $1", [waId]);
    c = { ...c, providerId: null, providerAlertsOptIn: null };
  }
  if (!c.providerId) {
    const providerId = await findProviderByWaId(waId);
    if (providerId) {
      await pool.query("UPDATE wa_contacts SET provider_id = $2, updated_at = now() WHERE wa_id = $1", [waId, providerId]);
      c = { ...c, providerId };
    }
  }
  return c;
}

export async function getContact(waId: string): Promise<Contact | null> {
  const r = await pool.query("SELECT * FROM wa_contacts WHERE wa_id = $1", [normalizeWaId(waId)]);
  return r.rows[0] ? rowToContact(r.rows[0]) : null;
}

export async function saveState(waId: string, state: BotState): Promise<void> {
  await pool.query("UPDATE wa_contacts SET state = $2::jsonb, updated_at = now() WHERE wa_id = $1", [waId, JSON.stringify(state)]);
}

export async function setLanguage(waId: string, lang: Lang): Promise<void> {
  await pool.query("UPDATE wa_contacts SET language = $2, updated_at = now() WHERE wa_id = $1", [waId, lang]);
}

export async function providerStillLinked(providerId: string, waId: string): Promise<boolean> {
  const local = waId.startsWith("297") ? waId.slice(3) : waId;
  const verifiedOnly = process.env["PROVIDER_WHATSAPP_VERIFICATION_REQUIRED"] === "true";
  const r = await pool.query(
    `SELECT 1 FROM provider_profiles WHERE id = $1 AND regexp_replace(coalesce(whatsapp, ''), '\\D', '', 'g') IN ($2, $3)
       AND ($4::boolean = false OR whatsapp_verified_number = $2)`,
    [providerId, waId, local, verifiedOnly]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Which WhatsApp numbers may act on a request ("own" it). A number written on the website form
 * is never trusted on its own (nobody verified it). A number owns a request when:
 *   - it created the request in WhatsApp (Meta verifies the sender; audit action submit_request_whatsapp), or
 *   - it linked the request with the code from the status page (audit action whatsapp_link_request).
 */
const OWNED_SQL = (alias: string, waParam: string, localParam: string) => `(
  (regexp_replace(${alias}.whatsapp, '\\D', '', 'g') IN (${waParam}, ${localParam})
     AND EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity_id = ${alias}.id AND a.action = 'submit_request_whatsapp'))
  OR EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity_id = ${alias}.id AND a.action = 'whatsapp_link_request' AND a.actor = 'whatsapp:' || ${waParam})
)`;

export async function ownsRequest(waId: string, requestId: string): Promise<boolean> {
  const local = waId.startsWith("297") ? waId.slice(3) : waId;
  const r = await pool.query(`SELECT 1 FROM customer_requests cr WHERE cr.id = $3 AND ${OWNED_SQL("cr", "$1", "$2")}`, [waId, local, requestId]);
  return (r.rowCount ?? 0) > 0;
}

/** Request ids this number owns (any status). */
export async function ownedRequestIds(waId: string, opts: { openOnly?: boolean } = {}): Promise<string[]> {
  const local = waId.startsWith("297") ? waId.slice(3) : waId;
  const r = await pool.query(
    `SELECT cr.id FROM customer_requests cr WHERE ${OWNED_SQL("cr", "$1", "$2")}
     ${opts.openOnly ? "AND cr.status NOT IN ('completed', 'cancelled')" : "AND cr.status <> 'cancelled'"}
     ORDER BY cr.created_at DESC LIMIT 50`, [waId, local]);
  return r.rows.map((x: { id: string }) => x.id);
}

/** WhatsApp numbers that get this request's updates (they own it and have written to the number). */
export async function waIdsForRequest(requestId: string): Promise<string[]> {
  const r = await pool.query(
    `SELECT c.wa_id FROM wa_contacts c JOIN customer_requests cr ON cr.id = $1
     WHERE ${OWNED_SQL("cr", "c.wa_id", "substr(c.wa_id, 4)")}`, [requestId]);
  return r.rows.map((x: { wa_id: string }) => x.wa_id);
}

/** The code shown on the status page to link a website request to WhatsApp. */
export function requestLinkCode(requestId: string): string {
  const secret = process.env["SESSION_SECRET"] || process.env["JWT_SECRET"] || "hasi";
  return crypto.createHmac("sha256", secret).update(`wa-link:${requestId}`).digest("hex").slice(0, 8).toUpperCase();
}

/** Open requests this number owns, newest first. */
export async function customerRequestsFor(waId: string, limit = 5): Promise<Array<{ id: string; requestNumber: string; status: string; statusToken: string; title: string; categoryId: string }>> {
  const local = waId.startsWith("297") ? waId.slice(3) : waId;
  const r = await pool.query(
    `SELECT cr.id, cr.request_number, cr.status, cr.status_token, cr.title, cr.category_id FROM customer_requests cr
     WHERE ${OWNED_SQL("cr", "$1", "$2")}
       AND cr.status NOT IN ('completed', 'cancelled')
     ORDER BY cr.created_at DESC LIMIT $3`,
    [waId, local, limit],
  );
  return r.rows.map((x: Record<string, string>) => ({
    id: x["id"], requestNumber: x["request_number"], status: x["status"], statusToken: x["status_token"], title: x["title"], categoryId: x["category_id"],
  }));
}

/** Does Hasi already know this number? (provider, or customer with an open request) */
export async function hasiKnows(waId: string): Promise<boolean> {
  if (await findProviderByWaId(waId)) return true;
  return (await customerRequestsFor(waId, 1)).length > 0;
}
