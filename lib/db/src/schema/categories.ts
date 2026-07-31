import { pgTable, text, boolean, timestamp, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const serviceCategoriesTable = pgTable("service_categories", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  nameEs: text("name_es").notNull(),
  slug: text("slug").notNull().unique(),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const serviceSubcategoriesTable = pgTable("service_subcategories", {
  id: text("id").primaryKey(),
  categoryId: text("category_id").notNull().references(() => serviceCategoriesTable.id),
  name: text("name").notNull(),
  nameEs: text("name_es").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertCategorySchema = createInsertSchema(serviceCategoriesTable).omit({ createdAt: true, updatedAt: true });
export const insertSubcategorySchema = createInsertSchema(serviceSubcategoriesTable).omit({ createdAt: true });
export type InsertCategory = z.infer<typeof insertCategorySchema>;
export type Category = typeof serviceCategoriesTable.$inferSelect;
export type Subcategory = typeof serviceSubcategoriesTable.$inferSelect;
