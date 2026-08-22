import { pgTable, text, boolean, timestamp, real, integer } from "drizzle-orm/pg-core";
    import { createInsertSchema } from "drizzle-zod";
    import { z } from "zod/v4";
    import { serviceCategoriesTable, serviceSubcategoriesTable } from "./categories";
    import { arubaAreasTable } from "./areas";

    export const secureTokensTable = pgTable("secure_tokens", {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    entityType: text("entity_type").notNull(), // 'customer_status' | 'comparison' | 'provider_invite' | 'completion' | 'review'
    entityId: text("entity_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    });

    export const customerRequestsTable = pgTable("customer_requests", {
    id: text("id").primaryKey(),
    requestNumber: text("request_number").notNull().unique(), // HA-1042
    preferredLanguage: text("preferred_language").notNull().default("en"),
    fullName: text("full_name").notNull(),
    whatsapp: text("whatsapp").notNull(),
    email: text("email").notNull(),
    categoryId: text("category_id").notNull().references(() => serviceCategoriesTable.id),
    subcategoryId: text("subcategory_id").references(() => serviceSubcategoriesTable.id),
    areaId: text("area_id").notNull().references(() => arubaAreasTable.id),
    address: text("address"), // private, not publicly exposed
    title: text("title").notNull(),
    description: text("description").notNull(),
    preferredDate: text("preferred_date"), // YYYY-MM-DD string
    isFlexibleDate: boolean("is_flexible_date").notNull().default(false),
    isUrgent: boolean("is_urgent").notNull().default(false),
    hasAccess: boolean("has_access").notNull().default(true),
    inspectionAccepted: boolean("inspection_accepted").notNull().default(false),
    budgetAwg: real("budget_awg"),
    status: text("status").notNull().default("received"), // standard statuses + on-call statuses
    /**
     * How the customer wants to be served.
     * 'standard' = scheduled / normal flow (default, preserves backward compat)
     * 'asap'     = as soon as possible
     * 'on_call'  = on-call now — triggers immediate provider notification
     */
    timingType: text("timing_type").notNull().default("standard"),
    // ── On-call protected fields ─────────────────────────────────────────────
    // These are hidden from providers until one is selected (Section 4 / 17).
    /** On-call: name of the on-site contact person */
    contactPerson: text("contact_person"),
    /** On-call: phone/WhatsApp of the on-site contact */
    contactNumberOncall: text("contact_number_oncall"),
    /** On-call: access codes, key location, entry instructions */
    accessInstructionsOncall: text("access_instructions_oncall"),
    /** On-call: Google Maps / Waze link to the property */
    mapLinkOncall: text("map_link_oncall"),
    /** On-call: customer's preferred hourly rate in AWG cents */
    preferredHourlyRateAwg: integer("preferred_hourly_rate_awg"),
    /** On-call: maximum amount the customer authorises, in AWG cents */
    maxAuthorizedAmountAwg: integer("max_authorized_amount_awg"),
    clarificationNotes: text("clarification_notes"),
    statusToken: text("status_token").notNull(),
    comparisonToken: text("comparison_token"),
    confirmationToken: text("confirmation_token"),
    reviewToken: text("review_token"),
    earlyAccessExpiresAt: timestamp("early_access_expires_at", { withTimezone: true }),
    autoReleasePaused: boolean("auto_release_paused").notNull().default(false),
    /** Set when a customer accepts an inspection — pauses provider matching independently of any admin pause */
    matchingPausedForInspection: boolean("matching_paused_for_inspection").notNull().default(false),
    earlyAccessReleased: boolean("early_access_released").notNull().default(false),
    /** Set to true before any distribution attempt so the background job can durably retry on failure. */
    earlyAccessGrantAttempted: boolean("early_access_grant_attempted").notNull().default(false),
    /** Set when a customer accepts an inspection offer — FK enforced at DB level */
    inspectionScheduledAt: timestamp("inspection_scheduled_at", { withTimezone: true }),
    inspectionProviderId: text("inspection_provider_id"),
    /** Idempotency guard: set when the first "options available" email is sent for a quote response */
    firstQuoteNotifiedAt: timestamp("first_quote_notified_at", { withTimezone: true }),
    /** Idempotency guard: set when the first "options available" email is sent for an inspection response */
    firstInspectionNotifiedAt: timestamp("first_inspection_notified_at", { withTimezone: true }),
    /** Set each time the background grouped-notifications job sends a "new option" email */
    lastOptionNotifiedAt: timestamp("last_option_notified_at", { withTimezone: true }),
    /** Optional: ID of the provider the customer came from when using a direct profile booking link */
    preferredProviderId: text("preferred_provider_id"),
    /** Optional: customer account ID — set when a logged-in customer submits or claims this request */
    customerId: text("customer_id"),
    /** Optional: property ID — set when the customer selected a saved property during submission */
    propertyId: text("property_id"),
    /** AC-specific: number of air conditioning units involved (set when categoryId === 'cat-003') */
    numAcUnits: integer("num_ac_units"),
    /** AC-specific: brand/model info (optional, set when categoryId === 'cat-003') */
    acDetails: text("ac_details"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
    });

    export const requestMediaTable = pgTable("request_media", {
    id: text("id").primaryKey(),
    requestId: text("request_id").notNull().references(() => customerRequestsTable.id),
    url: text("url").notNull(),
    mediaType: text("media_type").notNull().default("photo"), // 'photo' | 'video'
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    });

    export const requestStatusHistoryTable = pgTable("request_status_history", {
    id: text("id").primaryKey(),
    requestId: text("request_id").notNull().references(() => customerRequestsTable.id),
    status: text("status").notNull(),
    notes: text("notes"),
    changedBy: text("changed_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    });

    // Tracks server-issued presigned upload URLs; prevents forged/replayed media paths
    export const mediaUploadTokensTable = pgTable("media_upload_tokens", {
    id: text("id").primaryKey(),
    objectPath: text("object_path").notNull().unique(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    /** Optional authenticated owner for portal-specific upload capabilities. */
    issuerType: text("issuer_type"),
    issuerId: text("issuer_id"),
    /** Scoped workflow, e.g. provider_direct_create. */
    purpose: text("purpose"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    });

    export const requestSequenceTable = pgTable("request_sequence", {
    id: text("id").primaryKey().default("singleton"),
    lastNumber: integer("last_number").notNull().default(1000),
    });

    export const requestOpportunityEventsTable = pgTable("request_opportunity_events", {
    id: text("id").primaryKey(),
    requestId: text("request_id").notNull().references(() => customerRequestsTable.id),
    providerId: text("provider_id"), // nullable for system/admin events
    eventType: text("event_type").notNull(), // 'early_access_granted' | 'general_release_triggered' | 'release_paused' | 'release_unpaused'
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    });

    /**
     * on_call_responses — one row per provider who responds to an on-call request.
     * Protected job details (address, access, contact) are NEVER stored here;
     * they live on customer_requests and are only revealed to the selected provider.
     */
    export const onCallResponsesTable = pgTable("on_call_responses", {
      id: text("id").primaryKey(),
      requestId: text("request_id").notNull().references(() => customerRequestsTable.id),
      /** provider_profiles.id — text FK, no circular import */
      providerId: text("provider_id").notNull(),
      /**
       * 'available_now' | 'estimated_arrival' | 'call_out_fee' | 'hourly_rate'
       * | 'fixed_quote' | 'inspection_required' | 'clarification' | 'declined'
       */
      responseType: text("response_type").notNull(),
      /** Estimated minutes until arrival */
      arrivalEstimateMinutes: integer("arrival_estimate_minutes"),
      /** Call-out fee in AWG cents */
      calloutFeeAwg: integer("callout_fee_awg"),
      /** Hourly rate in AWG cents */
      hourlyRateAwg: integer("hourly_rate_awg"),
      /** Fixed quote total in AWG cents */
      fixedQuoteAwg: integer("fixed_quote_awg"),
      inspectionRequired: boolean("inspection_required").notNull().default(false),
      /** Short, non-sensitive provider note shown to the requester */
      note: text("note"),
      isSelected: boolean("is_selected").notNull().default(false),
      selectedAt: timestamp("selected_at", { withTimezone: true }),
      createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    });

    export const insertCustomerRequestSchema = createInsertSchema(customerRequestsTable).omit({ createdAt: true, updatedAt: true });
    export type CustomerRequest = typeof customerRequestsTable.$inferSelect;
    export type InsertCustomerRequest = z.infer<typeof insertCustomerRequestSchema>;
    export type SecureToken = typeof secureTokensTable.$inferSelect;
    export type RequestOpportunityEvent = typeof requestOpportunityEventsTable.$inferSelect;
    export type OnCallResponse = typeof onCallResponsesTable.$inferSelect;
    