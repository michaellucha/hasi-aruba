import { pgTable, text, boolean, timestamp, real, integer, index } from "drizzle-orm/pg-core";
    import { createInsertSchema } from "drizzle-zod";
    import { z } from "zod/v4";

    export const platformSettingsTable = pgTable("platform_settings", {
    id: text("id").primaryKey().default("singleton"),
    hasiWhatsappNumber: text("hasi_whatsapp_number").notNull().default("+2975000000"),
    hasiSupportEmail: text("hasi_support_email").notNull().default("support@hasiaruba.com"),
    hasiPublicUrl: text("hasi_public_url").notNull().default("https://hasiaruba.com"),
    billingCutoffDay: integer("billing_cutoff_day").notNull().default(26),
    invoiceGenerationFeeAwg: real("invoice_generation_fee_awg").notNull().default(1.0),
    foundingProviderEnabled: boolean("founding_provider_enabled").notNull().default(true),
    foundingProviderFreeJobs: integer("founding_provider_free_jobs").notNull().default(2),
    managedServiceEnabled: boolean("managed_service_enabled").notNull().default(false),
    feeCap2500: real("fee_cap_2500").notNull().default(500.0),
    preferredProviderEarlyAccessMinutes: integer("preferred_provider_early_access_minutes").notNull().default(30),
    maxActiveInvitations: integer("max_active_invitations").notNull().default(6),
    targetValidOptions: integer("target_valid_options").notNull().default(3),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
    // ── Hasi Assist feature toggles ───────────────────────────────────────────
    assistEnabled: boolean("assist_enabled").notNull().default(false),
    assistJobEnabled: boolean("assist_job_enabled").notNull().default(true),
    assistProviderEnabled: boolean("assist_provider_enabled").notNull().default(true),
    assistCompletionEnabled: boolean("assist_completion_enabled").notNull().default(true),
    assistTranslationEnabled: boolean("assist_translation_enabled").notNull().default(true),
    assistDailyLimitPerUser: integer("assist_daily_limit_per_user").notNull().default(20),
    assistHourlyLimitPerUser: integer("assist_hourly_limit_per_user").notNull().default(10),
    assistDailyLimitPerOrg: integer("assist_daily_limit_per_org").notNull().default(100),
    assistModelOverride: text("assist_model_override"),
    });

    export const pricingTiersTable = pgTable("pricing_tiers", {
    id: text("id").primaryKey(),
    minAwg: real("min_awg").notNull(),
    maxAwg: real("max_awg"),
    feeType: text("fee_type").notNull(), // 'flat' | 'percentage'
    feeValue: real("fee_value").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    });

    export const emailOutboxTable = pgTable("email_outbox", {
    id: text("id").primaryKey(),
    to: text("to").notNull(),
    subject: text("subject").notNull(),
    htmlBody: text("html_body").notNull(),
    status: text("status").notNull().default("queued"), // 'queued' | 'sent' | 'failed'
    resendMessageId: text("resend_message_id"),         // Resend-assigned ID on success
    sentAt: timestamp("sent_at", { withTimezone: true }),
    errorMessage: text("error_message"),                // safe, non-sensitive error on failure
    attemptCount: integer("attempt_count").notNull().default(0),
    /**
     * Attachments are not kept in the outbox, so a failed email with attachments is not retried from here (lib/emailRetry).
     * -1: never retried from the outbox either (a row from before this column, attachments unknown; or a time-limited link or code).
     */
    attachmentCount: integer("attachment_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).$onUpdate(() => new Date()),
    });

    export const auditLogsTable = pgTable("audit_logs", {
    id: text("id").primaryKey(),
    actor: text("actor").notNull(),
    actorRole: text("actor_role").notNull().default("system"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    description: text("description").notNull(),
    metadata: text("metadata"), // JSON string
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    }, (t) => [
    // WhatsApp request ownership looks up (action, entity_id); see lib/whatsapp/bot/contacts.ts.
    index("audit_logs_action_entity_idx").on(t.action, t.entityId),
    ]);

    export const insertPricingTierSchema = createInsertSchema(pricingTiersTable).omit({ createdAt: true });
    export type InsertPricingTier = z.infer<typeof insertPricingTierSchema>;
    export type PricingTier = typeof pricingTiersTable.$inferSelect;
    export type PlatformSettings = typeof platformSettingsTable.$inferSelect;
    export type AuditLog = typeof auditLogsTable.$inferSelect;
    export type EmailOutbox = typeof emailOutboxTable.$inferSelect;
    