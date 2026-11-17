import { pgTable, text, boolean, timestamp, real, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { serviceCategoriesTable } from "./categories";
import { arubaAreasTable } from "./areas";

export const adminAccountsTable = pgTable("admin_accounts", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  role: text("role").notNull().default("admin"), // 'admin' | 'staff'
  permissions: text("permissions").notNull().default("{}"), // JSON
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const providerAccountsTable = pgTable("provider_accounts", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"), // nullable — Google-only providers have no password
  hasPassword: boolean("has_password").notNull().default(true),
  googleId: text("google_id").unique(), // nullable — Google OAuth sub
  preferredLanguage: text("preferred_language").notNull().default("en"),
  passwordResetToken: text("password_reset_token"),       // secure random hex token
  passwordResetExpiresAt: timestamp("password_reset_expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const providerProfilesTable = pgTable("provider_profiles", {
  id: text("id").primaryKey(),
  accountId: text("account_id").references(() => providerAccountsTable.id),
  isCompany: boolean("is_company").notNull().default(false),
  legalName: text("legal_name"),
  displayName: text("display_name").notNull(),
  companyName: text("company_name").notNull().default(""),
  legalFirstName: text("legal_first_name").notNull().default(""),
  legalLastName: text("legal_last_name").notNull().default(""),
  bio: text("bio"),
  logoUrl: text("logo_url"),
  whatsapp: text("whatsapp"),
  /** Proven by a code sent from this number on WhatsApp; valid only while `whatsapp` still has these digits. */
  whatsappVerifiedNumber: text("whatsapp_verified_number"),
  whatsappVerifiedAt: timestamp("whatsapp_verified_at", { withTimezone: true }),
  /**
   * When the provider agreed to night dispatch calls (plan §11.0: Lucha's number calls them 17:00–08:00
   * about urgent Lucha jobs, on their verified number); null = no night calls.
   */
  nightCallsAt: timestamp("night_calls_at", { withTimezone: true }),
  email: text("email"),
  address: text("address"),
  languages: text("languages").notNull().default("en"), // comma-separated
  status: text("status").notNull().default("application_incomplete"),
  minimumCallout: real("minimum_callout"),
  inspectionPolicy: text("inspection_policy"), // 'free' | 'paid' | 'deducted'
  inspectionFee: real("inspection_fee"),
  quotesFromPhotos: boolean("quotes_from_photos").notNull().default(false),
  isFoundingProvider: boolean("is_founding_provider").notNull().default(false),
  foundingJobsUsed: integer("founding_jobs_used").notNull().default(0),
  isPaused: boolean("is_paused").notNull().default(false),
  // Verification badges
  badgeEmailVerified: boolean("badge_email_verified").notNull().default(false),
  badgePhoneVerified: boolean("badge_phone_verified").notNull().default(false),
  badgeIdentityVerified: boolean("badge_identity_verified").notNull().default(false),
  badgeBusinessRegVerified: boolean("badge_business_reg_verified").notNull().default(false),
  badgeCertificationVerified: boolean("badge_certification_verified").notNull().default(false),
  badgeHasiPreferred: boolean("badge_hasi_preferred").notNull().default(false),
  servesAllAruba: boolean("serves_all_aruba").notNull().default(false),
  hasDirectApproved: boolean("has_direct_approved").notNull().default(false),
  isHiddenFromDirectory: boolean("is_hidden_from_directory").notNull().default(false),
  profileSlug: text("profile_slug").unique(),
  // JSON: screening answers given on the provider application (admin review only, never public)
  applicationAnswers: text("application_answers"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const providerServicesTable = pgTable("provider_services", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  categoryId: text("category_id").notNull().references(() => serviceCategoriesTable.id),
  subcategoryId: text("subcategory_id"),
});

export const providerAreasTable = pgTable("provider_areas", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  areaId: text("area_id").notNull().references(() => arubaAreasTable.id),
});

export const providerWorkPhotosTable = pgTable("provider_work_photos", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  url: text("url").notNull(),
  caption: text("caption"),
  mediaType: text("media_type").notNull().default("photo"), // 'photo' | 'video'
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const providerAgreementsTable = pgTable("provider_agreements", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  agreementVersion: text("agreement_version").notNull(),
  language: text("language").notNull().default("en"),
  ipAddress: text("ip_address"),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertProviderAccountSchema = createInsertSchema(providerAccountsTable).omit({ createdAt: true });
export const insertProviderProfileSchema = createInsertSchema(providerProfilesTable).omit({ createdAt: true, updatedAt: true });
export type ProviderAccount = typeof providerAccountsTable.$inferSelect;
export type ProviderProfile = typeof providerProfilesTable.$inferSelect;
export type InsertProviderProfile = z.infer<typeof insertProviderProfileSchema>;
export type AdminAccount = typeof adminAccountsTable.$inferSelect;
export type ProviderAgreement = typeof providerAgreementsTable.$inferSelect;
