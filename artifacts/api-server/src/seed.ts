/**
 * Seed script — run once to populate required reference data.
 * Idempotent: checks before inserting.
 */
import { db, serviceCategoriesTable, arubaAreasTable, adminAccountsTable, platformSettingsTable, pricingTiersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { createHash } from "crypto";

const SALT = process.env.PASSWORD_SALT ?? "hasi-aruba-salt";

function hashPassword(plain: string): string {
  return createHash("sha256").update(`${SALT}:${plain}`).digest("hex");
}

function makeId(prefix: string, i: number) {
  return `${prefix}-${String(i).padStart(3, "0")}`;
}

const CATEGORIES: Array<{ id: string; name: string; nameEs: string; slug: string; sortOrder: number; isActive?: boolean }> = [
  // ── Active property-maintenance categories (launch order) ──────────────
  { id: "cat-000", name: "General Handyman & Maintenance", nameEs: "Mantenimiento General del Hogar", slug: "general-handyman-maintenance", sortOrder: 1 },
  { id: "cat-001", name: "Plumbing", nameEs: "Plomería", slug: "plumbing", sortOrder: 2 },
  { id: "cat-002", name: "Electrical", nameEs: "Electricidad", slug: "electrical", sortOrder: 3 },
  { id: "cat-003", name: "Air Conditioning & Refrigeration", nameEs: "Aire Acondicionado y Refrigeración", slug: "ac-refrigeration", sortOrder: 4 },
  { id: "cat-012", name: "Appliance Repair", nameEs: "Reparación de Electrodomésticos", slug: "appliance-repair", sortOrder: 5 },
  { id: "cat-004", name: "Painting", nameEs: "Pintura", slug: "painting", sortOrder: 6 },
  { id: "cat-005", name: "Tiling & Flooring", nameEs: "Azulejos y Pisos", slug: "tiling-flooring", sortOrder: 7 },
  { id: "cat-006", name: "Carpentry & Woodwork", nameEs: "Carpintería", slug: "carpentry", sortOrder: 8 },
  { id: "cat-007", name: "Masonry & Construction", nameEs: "Albañilería y Construcción", slug: "masonry", sortOrder: 9 },
  { id: "cat-015", name: "Roofing & Waterproofing", nameEs: "Techos e Impermeabilización", slug: "roofing", sortOrder: 10 },
  { id: "cat-008", name: "Landscaping & Gardening", nameEs: "Jardinería y Paisajismo", slug: "landscaping", sortOrder: 11 },
  { id: "cat-009", name: "Pool Maintenance", nameEs: "Mantenimiento de Piscinas", slug: "pool-maintenance", sortOrder: 12 },
  { id: "cat-010", name: "Cleaning Services", nameEs: "Servicios de Limpieza", slug: "cleaning", sortOrder: 13 },
  { id: "cat-016", name: "Pest Control", nameEs: "Control de Plagas", slug: "pest-control", sortOrder: 14 },
  { id: "cat-014", name: "Security Systems", nameEs: "Sistemas de Seguridad", slug: "security", sortOrder: 15 },
  { id: "cat-011", name: "Moving & Hauling", nameEs: "Mudanzas y Transporte", slug: "moving", sortOrder: 16 },
  { id: "cat-013", name: "Home Electronics & Installation", nameEs: "Electrónica del Hogar e Instalación", slug: "home-electronics-installation", sortOrder: 17 },
  { id: "cat-099", name: "Other Property Maintenance", nameEs: "Otro Mantenimiento de Propiedad", slug: "other-property-maintenance", sortOrder: 18 },
  // ── Hidden (non-property) — preserved for possible future re-activation ──
  { id: "cat-017", name: "Vehicle Repair & Services", nameEs: "Reparación de Vehículos", slug: "vehicle-repair", sortOrder: 19, isActive: false },
  { id: "cat-018", name: "Healthcare & Wellness", nameEs: "Salud y Bienestar", slug: "healthcare", sortOrder: 20, isActive: false },
  { id: "cat-019", name: "Beauty & Personal Care", nameEs: "Belleza y Cuidado Personal", slug: "beauty", sortOrder: 21, isActive: false },
  { id: "cat-020", name: "Photography & Video", nameEs: "Fotografía y Video", slug: "photography", sortOrder: 22, isActive: false },
  { id: "cat-021", name: "Event Services", nameEs: "Servicios para Eventos", slug: "events", sortOrder: 23, isActive: false },
];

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
