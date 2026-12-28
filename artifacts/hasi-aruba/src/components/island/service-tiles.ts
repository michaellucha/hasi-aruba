import {
  Wrench,
  Droplet,
  Zap,
  Snowflake,
  Refrigerator,
  TreePalm,
  Sparkles,
  Bug,
  House,
  type LucideIcon,
} from 'lucide-react';

// Short grid labels. The API still controls which categories are available and in what order.
export const tiles: Record<string, { en: string; es: string; Icon: LucideIcon }> = {
  'cat-000': { en: 'Handyman', es: 'Reparaciones', Icon: Wrench },
  'cat-001': { en: 'Plumbing', es: 'Plomería', Icon: Droplet },
  'cat-002': { en: 'Electrical', es: 'Electricidad', Icon: Zap },
  'cat-003': { en: 'AC service', es: 'Aire acondicionado', Icon: Snowflake },
  'cat-012': { en: 'Appliances', es: 'Aparatos', Icon: Refrigerator },
  'cat-009': { en: 'Pool & garden', es: 'Piscina y jardín', Icon: TreePalm },
  'cat-010': { en: 'Cleaning', es: 'Limpieza', Icon: Sparkles },
  'cat-016': { en: 'Pest control', es: 'Control de plagas', Icon: Bug },
  'cat-015': { en: 'Roofing', es: 'Techos', Icon: House },
};

/** The icon for a service; a wrench for one the map does not know yet. */
export const tileIcon = (id: string): LucideIcon => tiles[id]?.Icon ?? Wrench;
