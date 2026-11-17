/**
 * Hasi's service categories (17 Nov 2026): nine public categories. The older ones were merged into
 * the category that took them over (server: api-server/src/lib/serviceCategories.ts); their old
 * links (/request?category=<old id or slug>) go to the new category.
 */

/** Short descriptions under each category (services page, home page, request form). */
export const CATEGORY_DESCRIPTIONS: Record<string, { en: string; es: string }> = {
  'cat-000': {
    en: 'Repairs, painting, tiling, carpentry, masonry, moving, TV mounting and odd jobs',
    es: 'Reparaciones, pintura, azulejos, carpintería, albañilería, mudanzas, instalación de TV y trabajos varios',
  },
  'cat-001': {
    en: 'Leaks, drains, toilets, water heaters and pipes',
    es: 'Fugas, desagües, inodoros, calentadores de agua y tuberías',
  },
  'cat-002': {
    en: 'Wiring, outlets, lighting, breakers, security cameras and alarms',
    es: 'Cableado, enchufes, iluminación, breakers, cámaras de seguridad y alarmas',
  },
  'cat-003': {
    en: 'AC repair, cleaning, installation and refrigeration',
    es: 'Reparación, limpieza e instalación de aire acondicionado y refrigeración',
  },
  'cat-012': {
    en: 'Washer, dryer, fridge, oven and dishwasher repair',
    es: 'Reparación de lavadoras, secadoras, neveras, hornos y lavavajillas',
  },
  'cat-009': {
    en: 'Pool maintenance, landscaping and gardening',
    es: 'Mantenimiento de piscinas, paisajismo y jardinería',
  },
  'cat-010': {
    en: 'Home cleaning and deep cleaning of sofas, mattresses, carpets and upholstery',
    es: 'Limpieza de casa y limpieza profunda de sofás, colchones, alfombras y tapicería',
  },
  'cat-016': {
    en: 'Cockroaches, ants, termites, rodents and prevention',
    es: 'Cucarachas, hormigas, termitas, roedores y prevención',
  },
  'cat-015': {
    en: 'Roof repairs, leaks and waterproofing',
    es: 'Reparación de techos, goteras e impermeabilización',
  },
};

export function categoryDescription(id: string | undefined, lang: string): string | undefined {
  const d = id ? CATEGORY_DESCRIPTIONS[id] : undefined;
  return d ? (lang === 'es' ? d.es : d.en) : undefined;
}

/** Merged category ids → the category that took them over. */
export const MERGED_CATEGORIES: Record<string, string> = {
  'cat-004': 'cat-000', // Painting
  'cat-005': 'cat-000', // Tiling & Flooring
  'cat-006': 'cat-000', // Carpentry & Woodwork
  'cat-007': 'cat-000', // Masonry & Construction
  'cat-011': 'cat-000', // Moving & Hauling
  'cat-013': 'cat-000', // Home Electronics & Installation
  'cat-099': 'cat-000', // Other Property Maintenance
  'cat-014': 'cat-002', // Security Systems
  'cat-008': 'cat-009', // Landscaping & Gardening
};

/** Merged Hasi Direct job types → the one that took them over (Handyman & Maintenance). */
export const MERGED_DIRECT_CATEGORIES: Record<string, string> = {
  'dcat-006': 'dcat-001', // Painting & Finishing
  'dcat-009': 'dcat-001', // Security & Access
  'dcat-010': 'dcat-001', // Other Direct Work
};

/** Old slugs and plain words people (and older links) use → the current category id. */
const CATEGORY_ALIASES: Record<string, string> = {
  painting: 'cat-000', 'tiling-flooring': 'cat-000', tiling: 'cat-000', flooring: 'cat-000', carpentry: 'cat-000',
  masonry: 'cat-000', construction: 'cat-000', moving: 'cat-000', 'home-electronics-installation': 'cat-000',
  'tv-mounting': 'cat-000', 'other-property-maintenance': 'cat-000', other: 'cat-000', handyman: 'cat-000',
  maintenance: 'cat-000', security: 'cat-002', landscaping: 'cat-009', gardening: 'cat-009', garden: 'cat-009',
  pool: 'cat-009', 'pool-garden': 'cat-009', 'air-conditioning': 'cat-003', ac: 'cat-003', appliances: 'cat-012',
  roof: 'cat-015', pest: 'cat-016',
};

/**
 * The current category id for a `?category=` value that no longer matches an active category
 * (a merged id, an old slug or a plain word), or undefined when it means nothing to us.
 */
export function currentCategoryFor(value: string): string | undefined {
  const v = value.trim().toLowerCase();
  return MERGED_CATEGORIES[v] ?? CATEGORY_ALIASES[v];
}
