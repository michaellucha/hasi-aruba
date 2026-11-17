/**
 * Seed script — run once to populate required reference data.
 * Idempotent: checks before inserting.
 */
import { db, serviceCategoriesTable, arubaAreasTable, adminAccountsTable, platformSettingsTable, pricingTiersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { createHash } from "crypto";
import { SERVICE_CATEGORY_SEED } from "./lib/serviceCategories";

const SALT = process.env.PASSWORD_SALT ?? "hasi-aruba-salt";

function hashPassword(plain: string): string {
  return createHash("sha256").update(`${SALT}:${plain}`).digest("hex");
}

function makeId(prefix: string, i: number) {
  return `${prefix}-${String(i).padStart(3, "0")}`;
}

// Nine active public categories; the merged and non-property ones are seeded inactive (lib/serviceCategories.ts).
const CATEGORIES = SERVICE_CATEGORY_SEED;

const AREAS = [
  { name: "Oranjestad", nameEs: "Oranjestad" },
  { name: "Noord", nameEs: "Noord" },
  { name: "Eagle Beach / Manchebo", nameEs: "Eagle Beach / Manchebo" },
  { name: "Palm Beach", nameEs: "Palm Beach" },
  { name: "Santa Cruz", nameEs: "Santa Cruz" },
  { name: "Savaneta", nameEs: "Savaneta" },
  { name: "San Nicolas", nameEs: "San Nicolas" },
  { name: "Paradera", nameEs: "Paradera" },
  { name: "Tanki Leendert", nameEs: "Tanki Leendert" },
  { name: "Bubali", nameEs: "Bubali" },
  { name: "Piedra Plat", nameEs: "Piedra Plat" },
  { name: "Anywhere in Aruba", nameEs: "Cualquier lugar en Aruba" },
];

const PRICING_TIERS = [
  { minAwg: 0, maxAwg: 149.99, feeType: "flat", feeValue: 10, sortOrder: 1 },
  { minAwg: 150, maxAwg: 299.99, feeType: "flat", feeValue: 15, sortOrder: 2 },
  { minAwg: 300, maxAwg: 999.99, feeType: "percentage", feeValue: 10, sortOrder: 3 },
  { minAwg: 1000, maxAwg: 2499.99, feeType: "percentage", feeValue: 7.5, sortOrder: 4 },
  { minAwg: 2500, maxAwg: null, feeType: "percentage", feeValue: 5, sortOrder: 5 },
];

async function seed() {
  console.log("Seeding Hasi Aruba database...");

  // Categories
  const existingCats = await db.select().from(serviceCategoriesTable).limit(1);
  if (existingCats.length === 0) {
    console.log("Seeding categories...");
    for (const cat of CATEGORIES) {
      await db.insert(serviceCategoriesTable).values(cat);
    }
    console.log(`✓ ${CATEGORIES.length} categories inserted`);
  } else {
    console.log("Categories already seeded");
  }

  // Areas
  const existingAreas = await db.select().from(arubaAreasTable).limit(1);
  if (existingAreas.length === 0) {
    console.log("Seeding areas...");
    for (let i = 0; i < AREAS.length; i++) {
      await db.insert(arubaAreasTable).values({ id: makeId("area", i + 1), ...AREAS[i] });
    }
    console.log(`✓ ${AREAS.length} areas inserted`);
  } else {
    console.log("Areas already seeded");
  }

  // Admin account
  const existingAdmin = await db.select().from(adminAccountsTable).where(eq(adminAccountsTable.email, "admin@hasiaruba.com")).limit(1);
  if (existingAdmin.length === 0) {
    console.log("Creating admin account...");
    await db.insert(adminAccountsTable).values({
      id: "admin-001",
      email: "admin@hasiaruba.com",
      passwordHash: hashPassword("admin123"),
      name: "Hasi Admin",
      role: "admin",
    });
    console.log("✓ Admin account: admin@hasiaruba.com / admin123");
  } else {
    console.log("Admin account already exists");
  }

  // Platform settings
  const existingSettings = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1);
  if (existingSettings.length === 0) {
    console.log("Creating platform settings...");
    await db.insert(platformSettingsTable).values({ id: "singleton" });
    console.log("✓ Platform settings created");
  }

  // Pricing tiers
  const existingTiers = await db.select().from(pricingTiersTable).limit(1);
  if (existingTiers.length === 0) {
    console.log("Seeding pricing tiers...");
    for (let i = 0; i < PRICING_TIERS.length; i++) {
      const t = PRICING_TIERS[i];
      await db.insert(pricingTiersTable).values({ id: `tier-${i + 1}`, minAwg: t.minAwg, maxAwg: t.maxAwg ?? null, feeType: t.feeType, feeValue: t.feeValue, sortOrder: t.sortOrder });
    }
    console.log(`✓ ${PRICING_TIERS.length} pricing tiers inserted`);
  } else {
    console.log("Pricing tiers already seeded");
  }

  console.log("Seed complete!");
  process.exit(0);
}

seed().catch((err) => { console.error("Seed failed:", err); process.exit(1); });
