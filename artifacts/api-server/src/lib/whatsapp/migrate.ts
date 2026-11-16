import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { logger } from "../logger";

/**
 * Runtime migration for the WhatsApp channel (tables declared in lib/db/src/schema/whatsapp.ts).
 * New tables only; nothing existing is altered. Safe to run on every start.
 */
export async function ensureWhatsappTables(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS wa_contacts (
      wa_id text PRIMARY KEY,
      profile_name text,
      language text NOT NULL DEFAULT 'en',
      provider_id text,
      provider_alerts_opt_in timestamptz,
      state jsonb NOT NULL DEFAULT '{}'::jsonb,
      active_conversation_id text,
      last_inbound_at timestamptz,
      last_outbound_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS wa_contacts_provider_idx ON wa_contacts (provider_id)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS wa_messages (
      id bigserial PRIMARY KEY,
      wamid text,
      wa_id text NOT NULL,
      direction text NOT NULL,
      msg_type text NOT NULL,
      body text,
      status text NOT NULL DEFAULT 'received',
      error text,
      job_message_id text,
      conversation_id text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS wa_messages_wamid_uq ON wa_messages (wamid)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS wa_messages_wa_id_idx ON wa_messages (wa_id, created_at)`);
  // Incoming messages: when handling started (claimed_at) and finished (handled_at), so a delivery
  // retried after a crash is handled instead of dropped as a duplicate. Added once; every message
  // logged before then counts as handled (it was, under the old rule).
  await db.execute(sql`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'wa_messages' AND column_name = 'handled_at') THEN
        ALTER TABLE wa_messages ADD COLUMN handled_at timestamptz, ADD COLUMN claimed_at timestamptz;
        UPDATE wa_messages SET handled_at = created_at WHERE direction = 'in';
      END IF;
    END $$;
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS wa_router_assignments (
      wa_id text PRIMARY KEY, service_id text NOT NULL, updated_at timestamptz NOT NULL)
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS wa_router_menus (
      wa_id text PRIMARY KEY, menu_sent_at timestamptz NOT NULL)
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS wa_router_held (
      wamid text PRIMARY KEY, wa_id text NOT NULL, payload text NOT NULL, created_at timestamptz NOT NULL)
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS wa_router_held_wa_id ON wa_router_held (wa_id)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS wa_router_outbox (
      id bigserial PRIMARY KEY, service_id text NOT NULL, url text NOT NULL, body text NOT NULL,
      attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz, delivered_at timestamptz,
      last_error text, created_at timestamptz NOT NULL DEFAULT now())
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS wa_router_outbox_due ON wa_router_outbox (next_attempt_at) WHERE delivered_at IS NULL
  `);
  // Index on an existing table (no data change): WhatsApp request ownership reads audit_logs by (action, entity_id).
  await db.execute(sql`CREATE INDEX IF NOT EXISTS audit_logs_action_entity_idx ON audit_logs (action, entity_id)`);
  logger.info("Schema migration applied: WhatsApp channel tables (wa_contacts, wa_messages, wa_router_*)");
}
