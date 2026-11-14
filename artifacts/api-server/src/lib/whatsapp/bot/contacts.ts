import { pool } from "@workspace/db";
import { normalizeWaId } from "../config";
import type { Lang } from "./messages";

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
    language: r["language"] === "es" ? "es" : "en",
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
  const r = await pool.query(
    `SELECT id FROM provider_profiles
     WHERE whatsapp IS NOT NULL
       AND regexp_replace(whatsapp, '\\D', '', 'g') IN ($1, $2)
     ORDER BY (status = 'active') DESC, updated_at DESC
     LIMIT 1`,
    [waId, local],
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

/** Open requests for this WhatsApp number, newest first. */
export async function customerRequestsFor(waId: string, limit = 5): Promise<Array<{ id: string; requestNumber: string; status: string; statusToken: string; title: string; categoryId: string }>> {
  const local = waId.startsWith("297") ? waId.slice(3) : waId;
  const r = await pool.query(
    `SELECT id, request_number, status, status_token, title, category_id FROM customer_requests
     WHERE regexp_replace(whatsapp, '\\D', '', 'g') IN ($1, $2)
       AND status NOT IN ('completed', 'cancelled')
     ORDER BY created_at DESC LIMIT $3`,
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
