/**
 * Customer accounts tied to a WhatsApp number.
 *
 * A number is only ever trusted when Meta delivered a message from it to the Hasi bot (never
 * because someone typed it into a form). Such a number gets a customer account of its own:
 * no email, no password. The person opens it with a one-time link the bot sends them in that
 * same chat. An email account can connect a number too ("both"), again only through a message
 * sent from that number.
 *
 * One-time tokens live in the existing secure_tokens table, stored as a SHA-256 hash.
 */
import crypto from "node:crypto";
import { db, pool, customerAccountsTable, secureTokensTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { generateId, generateSecureToken } from "./tokens";
import { logAudit } from "./audit";
import { normalizeWaId } from "./whatsapp/config";
import { ownedRequestIds } from "./whatsapp/bot/contacts";

const LOGIN_MINUTES = 15;
const CONNECT_MINUTES = 15;
const LOGIN = "customer_login";
const CONNECT = "customer_wa_connect";

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export type PhoneAccount = { id: string; email: string | null; name: string; whatsappId: string | null; preferredLanguage: string };

const COLS = {
  id: customerAccountsTable.id, email: customerAccountsTable.email, name: customerAccountsTable.name,
  whatsappId: customerAccountsTable.whatsappId, preferredLanguage: customerAccountsTable.preferredLanguage,
};

export async function accountForWa(waId: string): Promise<PhoneAccount | null> {
  const [a] = await db.select(COLS).from(customerAccountsTable).where(eq(customerAccountsTable.whatsappId, normalizeWaId(waId))).limit(1);
  return a ?? null;
}

/** The account of this WhatsApp number, created when there is none yet. */
export async function findOrCreateAccountForWa(waId: string, name: string | null, language: string): Promise<PhoneAccount> {
  const id = normalizeWaId(waId);
  const existing = await accountForWa(id);
  if (existing) return existing;
  // Two messages at once: the unique index lets only one insert through.
  await pool.query(
    `INSERT INTO customer_accounts (id, email, has_password, name, whatsapp_id, whatsapp_verified_at, preferred_language)
     VALUES ($1, NULL, false, $2, $3, now(), $4) ON CONFLICT DO NOTHING`,
    [generateId(), (name ?? "").trim().slice(0, 100) || `+${id}`, id, language === "es" ? "es" : "en"],
  );
  const created = await accountForWa(id);
  if (!created) throw new Error("Could not create the customer account for a WhatsApp number");
  await logAudit({
    actor: `whatsapp:${id}`, actorRole: "customer", action: "customer_account_whatsapp", entityType: "customer",
    entityId: created.id, description: `Customer account for WhatsApp number …${id.slice(-4)}`,
  }).catch(() => {});
  return created;
}

/** Put the requests this number owns on WhatsApp into its account (never one that has an account already). */
export async function attachOwnedRequests(accountId: string, waId: string): Promise<number> {
  const ids = await ownedRequestIds(normalizeWaId(waId));
  if (ids.length === 0) return 0;
  const r = await pool.query("UPDATE customer_requests SET customer_id = $1 WHERE id = ANY($2) AND customer_id IS NULL", [accountId, ids]);
  return r.rowCount ?? 0;
}

export async function createToken(entityType: string, entityId: string, raw: string, minutes: number): Promise<void> {
  // Only the newest link or code of a kind works for an account.
  await pool.query("UPDATE secure_tokens SET used_at = now() WHERE entity_type = $1 AND entity_id = $2 AND used_at IS NULL", [entityType, entityId]);
  await db.insert(secureTokensTable).values({
    id: generateId(), token: sha(`${entityType}:${raw}`), entityType, entityId, expiresAt: new Date(Date.now() + minutes * 60_000),
  });
}

/** Use a token once; returns the account id it was made for, or null (wrong, used or expired). */
export async function consumeToken(entityType: string, raw: string): Promise<string | null> {
  if (!raw || raw.length > 200) return null;
  const r = await pool.query(
    `UPDATE secure_tokens SET used_at = now()
     WHERE token = $1 AND entity_type = $2 AND used_at IS NULL AND expires_at > now() RETURNING entity_id`,
    [sha(`${entityType}:${raw}`), entityType]);
  return (r.rows[0]?.entity_id as string | undefined) ?? null;
}

/** A one-time sign-in token for the account (15 minutes). Sent only into the account's own WhatsApp chat. */
export async function createLoginToken(accountId: string): Promise<string> {
  const raw = generateSecureToken(24);
  await createToken(LOGIN, accountId, raw, LOGIN_MINUTES);
  return raw;
}

export async function consumeLoginToken(raw: string): Promise<PhoneAccount | null> {
  const accountId = await consumeToken(LOGIN, raw);
  if (!accountId) return null;
  const [a] = await db.select(COLS).from(customerAccountsTable).where(eq(customerAccountsTable.id, accountId)).limit(1);
  return a ?? null;
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I

/** A 10-character code that is easy to read and type (no 0/O, 1/I). */
export function readableCode(): string {
  const bytes = crypto.randomBytes(10);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

/** A code a signed-in customer sends from their WhatsApp to connect that number to their account. */
export async function createConnectCode(accountId: string): Promise<string> {
  const code = readableCode();
  await createToken(CONNECT, accountId, code, CONNECT_MINUTES);
  return code;
}

export type ConnectResult = "connected" | "already" | "bad_code" | "number_in_use";

/**
 * Connect a WhatsApp number to the account a code was made for. `waId` must come from an inbound
 * WhatsApp message. A phone-only account of that number (no email, password or Google) is merged
 * into the target; a number that belongs to another full account is refused.
 */
export async function connectWhatsapp(code: string, waId: string): Promise<{ result: ConnectResult; accountId?: string }> {
  const id = normalizeWaId(waId);
  const accountId = await consumeToken(CONNECT, code.trim().toUpperCase());
  if (!accountId) return { result: "bad_code" };
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const target = (await client.query("SELECT id, whatsapp_id FROM customer_accounts WHERE id = $1 FOR UPDATE", [accountId])).rows[0] as { id: string; whatsapp_id: string | null } | undefined;
    if (!target) { await client.query("ROLLBACK"); return { result: "bad_code" }; }
    if (target.whatsapp_id === id) { await client.query("COMMIT"); return { result: "already", accountId }; }
    const other = (await client.query(
      "SELECT id, email, password_hash, google_id FROM customer_accounts WHERE whatsapp_id = $1 AND id <> $2 FOR UPDATE", [id, accountId],
    )).rows[0] as { id: string; email: string | null; password_hash: string | null; google_id: string | null } | undefined;
    if (other) {
      if (other.email || other.password_hash || other.google_id) { await client.query("ROLLBACK"); return { result: "number_in_use" }; }
      // The number's own account has nothing but its requests and places: move them, then remove it.
      await client.query("UPDATE customer_requests SET customer_id = $1 WHERE customer_id = $2", [accountId, other.id]);
      await client.query("UPDATE customer_properties SET customer_id = $1 WHERE customer_id = $2", [accountId, other.id]);
      await client.query("DELETE FROM customer_accounts WHERE id = $1", [other.id]);
    }
    await client.query("UPDATE customer_accounts SET whatsapp_id = $1, whatsapp_verified_at = now(), updated_at = now() WHERE id = $2", [id, accountId]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await attachOwnedRequests(accountId, id).catch(() => 0);
  await logAudit({
    actor: `whatsapp:${id}`, actorRole: "customer", action: "customer_whatsapp_connected", entityType: "customer",
    entityId: accountId, description: `WhatsApp number …${id.slice(-4)} connected to a customer account`,
  }).catch(() => {});
  return { result: "connected", accountId };
}

/** "+297 555 1234" for display. */
export function displayPhone(whatsappId: string | null): string | null {
  if (!whatsappId) return null;
  return whatsappId.startsWith("297") && whatsappId.length === 10 ? `+297 ${whatsappId.slice(3, 6)} ${whatsappId.slice(6)}` : `+${whatsappId}`;
}
