import { pgTable, text, boolean, timestamp, real } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { jobsTable } from "./jobs";
import { providerProfilesTable } from "./providers";

export const reviewsTable = pgTable("reviews", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().references(() => jobsTable.id),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  overallRating: real("overall_rating").notNull(),
  qualityRating: real("quality_rating"),
  communicationRating: real("communication_rating"),
  punctualityRating: real("punctuality_rating"),
  priceAccuracyRating: real("price_accuracy_rating"),
  reviewText: text("review_text"),
  reviewerFirstName: text("reviewer_first_name"),
  allowFirstName: boolean("allow_first_name").notNull().default(false),
  allowWorkPhotos: boolean("allow_work_photos").notNull().default(false),
  isVerified: boolean("is_verified").notNull().default(true),
  isHidden: boolean("is_hidden").notNull().default(false),
  hiddenReason: text("hidden_reason"),
  hiddenBy: text("hidden_by"),
  providerResponse: text("provider_response"),
  providerResponseAt: timestamp("provider_response_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertReviewSchema = createInsertSchema(reviewsTable).omit({ createdAt: true });
export type Review = typeof reviewsTable.$inferSelect;
export type InsertReview = z.infer<typeof insertReviewSchema>;
