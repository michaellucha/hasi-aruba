/**
 * Hasi's service categories (Michael, 17 Nov 2026: "most handymen do most things, but appliances and
 * plumbing need their own category"; pest control and roofing stay their own).
 *
 * Public (Hasi Public): nine categories. Hasi Direct: seven job types (Lucha's trades have no pest
 * control or roofing, so Direct does not need them). The older categories are never deleted: they stay
 * in the database, inactive, and point to the category that took them over (the MERGES maps). The
 * startup migration (seed-startup.ts, mergeCategoryReferences) moves their references over.
 */
import { eq } from "drizzle-orm";
import { db, directCategoriesTable, serviceCategoriesTable } from "@workspace/db";

export type CategorySeed = { id: string; name: string; nameEs: string; slug: string; sortOrder: number; isActive: boolean };

/** The nine active public categories, in the order customers see them. Slugs are unchanged (links keep working). */
export const PUBLIC_CATEGORIES: CategorySeed[] = [
  { id: "cat-000", name: "Handyman & Maintenance", nameEs: "Mantenimiento y Reparaciones", slug: "general-handyman-maintenance", sortOrder: 1, isActive: true },
  { id: "cat-001", name: "Plumbing", nameEs: "Plomería", slug: "plumbing", sortOrder: 2, isActive: true },
  { id: "cat-002", name: "Electrical", nameEs: "Electricidad", slug: "electrical", sortOrder: 3, isActive: true },
  { id: "cat-003", name: "Air Conditioning", nameEs: "Aire Acondicionado", slug: "ac-refrigeration", sortOrder: 4, isActive: true },
  { id: "cat-012", name: "Appliances", nameEs: "Electrodomésticos", slug: "appliance-repair", sortOrder: 5, isActive: true },
  { id: "cat-009", name: "Pool & Garden", nameEs: "Piscina y Jardín", slug: "pool-maintenance", sortOrder: 6, isActive: true },
  { id: "cat-010", name: "Cleaning", nameEs: "Limpieza", slug: "cleaning", sortOrder: 7, isActive: true },
  { id: "cat-016", name: "Pest Control", nameEs: "Control de Plagas", slug: "pest-control", sortOrder: 8, isActive: true },
  { id: "cat-015", name: "Roofing & Waterproofing", nameEs: "Techos e Impermeabilización", slug: "roofing", sortOrder: 9, isActive: true },
];

/** Older public categories → the category that took them over. Kept (inactive) with their own names. */
export const PUBLIC_CATEGORY_MERGES: Record<string, string> = {
  "cat-004": "cat-000", // Painting
  "cat-005": "cat-000", // Tiling & Flooring
  "cat-006": "cat-000", // Carpentry & Woodwork
  "cat-007": "cat-000", // Masonry & Construction
  "cat-011": "cat-000", // Moving & Hauling
  "cat-013": "cat-000", // Home Electronics & Installation (TV mounting)
  "cat-099": "cat-000", // Other Property Maintenance
  "cat-014": "cat-002", // Security Systems (cameras, alarms) → Electrical
  "cat-008": "cat-009", // Landscaping & Gardening → Pool & Garden
};

/** Every public category row the seed knows: the nine, the merged ones (inactive), the hidden non-property ones. */
export const SERVICE_CATEGORY_SEED: CategorySeed[] = [
  ...PUBLIC_CATEGORIES,
  { id: "cat-004", name: "Painting", nameEs: "Pintura", slug: "painting", sortOrder: 101, isActive: false },
  { id: "cat-005", name: "Tiling & Flooring", nameEs: "Azulejos y Pisos", slug: "tiling-flooring", sortOrder: 102, isActive: false },
  { id: "cat-006", name: "Carpentry & Woodwork", nameEs: "Carpintería", slug: "carpentry", sortOrder: 103, isActive: false },
  { id: "cat-007", name: "Masonry & Construction", nameEs: "Albañilería y Construcción", slug: "masonry", sortOrder: 104, isActive: false },
  { id: "cat-011", name: "Moving & Hauling", nameEs: "Mudanzas y Transporte", slug: "moving", sortOrder: 105, isActive: false },
  { id: "cat-013", name: "Home Electronics & Installation", nameEs: "Electrónica del Hogar e Instalación", slug: "home-electronics-installation", sortOrder: 106, isActive: false },
  { id: "cat-099", name: "Other Property Maintenance", nameEs: "Otro Mantenimiento de Propiedad", slug: "other-property-maintenance", sortOrder: 107, isActive: false },
  { id: "cat-014", name: "Security Systems", nameEs: "Sistemas de Seguridad", slug: "security", sortOrder: 108, isActive: false },
  { id: "cat-008", name: "Landscaping & Gardening", nameEs: "Jardinería y Paisajismo", slug: "landscaping", sortOrder: 109, isActive: false },
  // Hidden (non-property), preserved for possible future re-activation.
  { id: "cat-017", name: "Vehicle Repair & Services", nameEs: "Reparación de Vehículos", slug: "vehicle-repair", sortOrder: 19, isActive: false },
  { id: "cat-018", name: "Healthcare & Wellness", nameEs: "Salud y Bienestar", slug: "healthcare", sortOrder: 20, isActive: false },
  { id: "cat-019", name: "Beauty & Personal Care", nameEs: "Belleza y Cuidado Personal", slug: "beauty", sortOrder: 21, isActive: false },
  { id: "cat-020", name: "Photography & Video", nameEs: "Fotografía y Video", slug: "photography", sortOrder: 22, isActive: false },
  { id: "cat-021", name: "Event Services", nameEs: "Servicios para Eventos", slug: "events", sortOrder: 23, isActive: false },
];

/** The seven active Hasi Direct job types (same names as the public ones). */
export const DIRECT_CATEGORIES: CategorySeed[] = [
  { id: "dcat-001", name: "Handyman & Maintenance", nameEs: "Mantenimiento y Reparaciones", slug: "general-maintenance", sortOrder: 1, isActive: true },
  { id: "dcat-003", name: "Plumbing", nameEs: "Plomería", slug: "plumbing", sortOrder: 2, isActive: true },
  { id: "dcat-004", name: "Electrical", nameEs: "Electricidad", slug: "electrical", sortOrder: 3, isActive: true },
  { id: "dcat-002", name: "Air Conditioning", nameEs: "Aire Acondicionado", slug: "air-conditioning", sortOrder: 4, isActive: true },
  { id: "dcat-005", name: "Appliances", nameEs: "Electrodomésticos", slug: "appliance-repair", sortOrder: 5, isActive: true },
  { id: "dcat-008", name: "Pool & Garden", nameEs: "Piscina y Jardín", slug: "pool-outdoor", sortOrder: 6, isActive: true },
  { id: "dcat-007", name: "Cleaning", nameEs: "Limpieza", slug: "cleaning", sortOrder: 7, isActive: true },
];

/** Older Hasi Direct job types → the one that took them over (all into Handyman & Maintenance). */
export const DIRECT_CATEGORY_MERGES: Record<string, string> = {
  "dcat-006": "dcat-001", // Painting & Finishing
  "dcat-009": "dcat-001", // Security & Access (locks, keyboxes)
  "dcat-010": "dcat-001", // Other Direct Work
};

export const DIRECT_CATEGORY_SEED: CategorySeed[] = [
  ...DIRECT_CATEGORIES,
  { id: "dcat-006", name: "Painting & Finishing", nameEs: "Pintura y Acabados", slug: "painting-finishing", sortOrder: 101, isActive: false },
  { id: "dcat-009", name: "Security & Access", nameEs: "Seguridad y Acceso", slug: "security-access", sortOrder: 102, isActive: false },
  { id: "dcat-010", name: "Other Direct Work", nameEs: "Otro Trabajo Directo", slug: "other-direct-work", sortOrder: 103, isActive: false },
];

/**
 * What each public category covers, in English, for Hasi Assist's category guess (so "paint my
 * wall" lands in Handyman now that Painting is part of it). Not shown to customers.
 */
export const CATEGORY_HINTS: Record<string, string> = {
  "cat-000": "repairs, painting, tiling and flooring, carpentry, doors and windows, masonry, moving and hauling, TV mounting and home electronics, furniture assembly, odd jobs",
  "cat-001": "leaks, drains, toilets, taps, showers, water heaters, pipes, water pressure",
  "cat-002": "wiring, outlets, lights, breakers, power, security cameras and alarms",
  "cat-003": "air conditioning (airco) repair, cleaning and installation, refrigeration",
  "cat-012": "washer, dryer, fridge, oven, stove, microwave and dishwasher repair",
  "cat-009": "pool maintenance and repair, garden, landscaping, lawn, trees, irrigation",
  "cat-010": "home cleaning and deep cleaning: sofas, mattresses, carpets, upholstery",
  "cat-016": "insects, cockroaches, ants, termites, mosquitoes, rodents",
  "cat-015": "roof repairs, roof leaks, waterproofing",
};

/**
 * The category a public category id stands for now: a merged category that is inactive gives the
 * category that took it over (a form or WhatsApp draft from before the change); anything else as is.
 */
export async function currentCategoryId(id: string): Promise<string> {
  const to = PUBLIC_CATEGORY_MERGES[id];
  if (!to) return id;
  const [row] = await db.select({ isActive: serviceCategoriesTable.isActive }).from(serviceCategoriesTable)
    .where(eq(serviceCategoriesTable.id, id)).limit(1);
  return row && row.isActive ? id : to;
}

/** Same for a Hasi Direct job type. */
export async function currentDirectCategoryId(id: string): Promise<string> {
  const to = DIRECT_CATEGORY_MERGES[id];
  if (!to) return id;
  const [row] = await db.select({ isActive: directCategoriesTable.isActive }).from(directCategoriesTable)
    .where(eq(directCategoriesTable.id, id)).limit(1);
  return row && row.isActive ? id : to;
}
