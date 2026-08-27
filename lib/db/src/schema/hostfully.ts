import {
  boolean,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { luchaPropertiesTable } from "./direct";
import { directAssignmentsTable } from "./direct";
import { providerProfilesTable } from "./providers";

/**
 * Hostfully is deliberately modeled as an external, read-only source.
 * Hasi keeps normalized snapshots so operations continue to work during an
 * outage and so historical proof can refer to the state at service time.
 */
export const hostfullyIntegrationTable = pgTable("hostfully_integration", {
  id: text("id").primaryKey().default("singleton"),
  agencyUid: text("agency_uid"),
  apiBaseUrl: text("api_base_url").notNull().default("https://sandbox-api.hostfully.com"),
  syncStatus: text("sync_status").notNull().default("not_configured"),
  lastSyncStartedAt: timestamp("last_sync_started_at", { withTimezone: true }),
  lastSyncCompletedAt: timestamp("last_sync_completed_at", { withTimezone: true }),
  lastSuccessfulSyncAt: timestamp("last_successful_sync_at", { withTimezone: true }),
  lastSyncError: text("last_sync_error"),
  lastSyncErrorCode: text("last_sync_error_code"),
  reviewSyncStatus: text("review_sync_status").notNull().default("not_synced"),
  lastReviewSyncAt: timestamp("last_review_sync_at", { withTimezone: true }),
  lastReviewSyncError: text("last_review_sync_error"),
  lastWebhookAt: timestamp("last_webhook_at", { withTimezone: true }),
  webhookStatus: text("webhook_status").notNull().default("not_configured"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const hostfullyPropertiesTable = pgTable("hostfully_properties", {
  id: text("id").primaryKey(),
  propertyUid: text("property_uid").notNull().unique(),
  name: text("name").notNull(),
  address: text("address"),
  city: text("city"),
  country: text("country"),
  timezone: text("timezone").notNull().default("America/Aruba"),
  isActive: boolean("is_active").notNull().default(true),
  rawJson: jsonb("raw_json").$type<Record<string, unknown>>().notNull().default({}),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const hostfullyReservationsTable = pgTable("hostfully_reservations", {
  id: text("id").primaryKey(),
  reservationUid: text("reservation_uid").notNull().unique(),
  propertyUid: text("property_uid").notNull(),
  status: text("status").notNull().default("unknown"),
  arrivalAt: timestamp("arrival_at", { withTimezone: true }),
  departureAt: timestamp("departure_at", { withTimezone: true }),
  arrivalDate: text("arrival_date"),
  departureDate: text("departure_date"),
  isBlocked: boolean("is_blocked").notNull().default(false),
  guestCount: integer("guest_count"),
  rawJson: jsonb("raw_json").$type<Record<string, unknown>>().notNull().default({}),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => ({
  propertyIdx: uniqueIndex("hostfully_reservations_property_uid_idx").on(table.propertyUid, table.reservationUid),
}));

export const hostfullyReviewsTable = pgTable("hostfully_reviews", {
  id: text("id").primaryKey(),
  reviewUid: text("review_uid").notNull().unique(),
  propertyUid: text("property_uid").notNull(),
  rating: real("rating").notNull(),
  reviewDate: timestamp("review_date", { withTimezone: true }).notNull(),
  reviewText: text("review_text"),
  source: text("source"),
  responseText: text("response_text"),
  maintenanceMentioned: boolean("maintenance_mentioned").notNull().default(false),
  suggestedCategoryId: text("suggested_category_id"),
  handledAt: timestamp("handled_at", { withTimezone: true }),
  handledBy: text("handled_by"),
  handledByRole: text("handled_by_role"),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => ({
  propertyReviewIdx: uniqueIndex("hostfully_reviews_property_review_idx").on(table.propertyUid, table.reviewUid),
}));

export const hostfullyPropertyLinksTable = pgTable("hostfully_property_links", {
  id: text("id").primaryKey(),
  luchaPropertyId: text("lucha_property_id").notNull().unique().references(() => luchaPropertiesTable.id, { onDelete: "cascade" }),
  hostfullyPropertyUid: text("hostfully_property_uid").notNull().unique().references(() => hostfullyPropertiesTable.propertyUid, { onDelete: "cascade" }),
  matchSource: text("match_source").notNull().default("manual"), // manual | auto_name | auto_address
  confidence: real("confidence").notNull().default(1),
  matchedBy: text("matched_by"),
  matchedAt: timestamp("matched_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const hostfullyWebhookEventsTable = pgTable("hostfully_webhook_events", {
  id: text("id").primaryKey(),
  eventId: text("event_id").notNull().unique(),
  eventType: text("event_type").notNull(),
  propertyUid: text("property_uid"),
  reservationUid: text("reservation_uid"),
  payloadJson: jsonb("payload_json").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").notNull().default("received"), // received | processed | failed
  error: text("error"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
});

export const directOperationalSnapshotsTable = pgTable("direct_operational_snapshots", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().unique().references(() => directAssignmentsTable.id, { onDelete: "cascade" }),
  providerId: text("provider_id").references(() => providerProfilesTable.id, { onDelete: "set null" }),
  status: text("status").notNull(),
  statusLabel: text("status_label").notNull(),
  occupancy: text("occupancy").notNull(), // occupied | vacant | blocked | unknown
  serviceWindow: text("service_window"),
  sourceUpdatedAt: timestamp("source_updated_at", { withTimezone: true }),
  contextJson: jsonb("context_json").$type<Record<string, unknown>>().notNull().default({}),
  capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
});

export const directConductAcknowledgmentsTable = pgTable("direct_conduct_acknowledgments", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().references(() => directAssignmentsTable.id, { onDelete: "cascade" }),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id, { onDelete: "cascade" }),
  protocolVersion: text("protocol_version").notNull(),
  contextVersion: text("context_version").notNull().default(""),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  assignmentProviderUnique: uniqueIndex("direct_conduct_ack_assignment_provider_idx").on(table.assignmentId, table.providerId),
}));