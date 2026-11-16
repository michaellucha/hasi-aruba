import { pgTable, text, timestamp, integer, bigserial, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";

/**
 * WhatsApp channel for Hasi (one shared Sync Technologies number).
 *
 * Why new tables: Hasi had no WhatsApp state. The bot needs to remember who a WhatsApp
 * number is (customer / provider), where they are in a conversation, and when they last
 * wrote (WhatsApp's 24-hour rule decides whether a free message or a paid template is
 * needed). The message log de-duplicates Meta's retries by wamid. The wa_router_* tables
 * belong to the front door that shares the number with Aruba Theory.
 * Created at runtime in seed-startup.ts (CREATE TABLE IF NOT EXISTS), declared here so
 * drizzle-kit never proposes dropping them.
 */

export const waContactsTable = pgTable("wa_contacts", {
  /** WhatsApp id: digits only with country code, e.g. 2975551234. */
  waId: text("wa_id").primaryKey(),
  profileName: text("profile_name"),
  language: text("language").notNull().default("en"), // 'en' | 'es'
  /** Set when the number matches a provider profile (provider_profiles.whatsapp). */
  providerId: text("provider_id"),
  /** Provider agreed to receive job alerts on WhatsApp. */
  providerAlertsOptIn: timestamp("provider_alerts_opt_in", { withTimezone: true }),
  /** Bot conversation state: { flow, step, data }. */
  state: jsonb("state").notNull().default({}),
  /** Job conversation this person is currently talking in (for relayed chat). */
  activeConversationId: text("active_conversation_id"),
  lastInboundAt: timestamp("last_inbound_at", { withTimezone: true }),
  lastOutboundAt: timestamp("last_outbound_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [
  index("wa_contacts_provider_idx").on(t.providerId),
]);

export const waMessagesTable = pgTable("wa_messages", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  /** Meta message id. Unique, so a retried webhook is handled once. Null until Meta accepts an outbound message. */
  wamid: text("wamid"),
  waId: text("wa_id").notNull(),
  direction: text("direction").notNull(), // 'in' | 'out'
  msgType: text("msg_type").notNull(), // text | image | interactive | template | document | ...
  /** Short text for the admin log (never the full media). */
  body: text("body"),
  /** Delivery status for outbound: queued | sent | delivered | read | failed | skipped. */
  status: text("status").notNull().default("received"),
  error: text("error"),
  /** Link to the job chat message this mirrors, when relayed. */
  jobMessageId: text("job_message_id"),
  conversationId: text("conversation_id"),
  /** Incoming: when handling started and finished, so a retried delivery after a crash is handled once. */
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  handledAt: timestamp("handled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("wa_messages_wamid_uq").on(t.wamid),
  index("wa_messages_wa_id_idx").on(t.waId, t.createdAt),
]);

// ── Front door (shared number) ─────────────────────────────────────────────────

export const waRouterAssignmentsTable = pgTable("wa_router_assignments", {
  waId: text("wa_id").primaryKey(),
  serviceId: text("service_id").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

export const waRouterMenusTable = pgTable("wa_router_menus", {
  waId: text("wa_id").primaryKey(),
  menuSentAt: timestamp("menu_sent_at", { withTimezone: true }).notNull(),
});

export const waRouterHeldTable = pgTable("wa_router_held", {
  wamid: text("wamid").primaryKey(),
  waId: text("wa_id").notNull(),
  payload: text("payload").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
}, (t) => [
  index("wa_router_held_wa_id").on(t.waId),
]);

export const waRouterOutboxTable = pgTable("wa_router_outbox", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  serviceId: text("service_id").notNull(),
  url: text("url").notNull(),
  body: text("body").notNull(),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type WaContact = typeof waContactsTable.$inferSelect;
export type WaMessage = typeof waMessagesTable.$inferSelect;
