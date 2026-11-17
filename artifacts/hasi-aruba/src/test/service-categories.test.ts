import { describe, expect, it } from 'vitest';
import { categoryDescription, currentCategoryFor } from '../lib/service-categories';

describe('service categories (nine since 17 Nov 2026)', () => {
  it('sends old category links to the category that took them over', () => {
    expect(currentCategoryFor('cat-004')).toBe('cat-000'); // Painting → Handyman & Maintenance
    expect(currentCategoryFor('cat-013')).toBe('cat-000'); // TV mounting
    expect(currentCategoryFor('cat-014')).toBe('cat-002'); // Security systems → Electrical
    expect(currentCategoryFor('cat-008')).toBe('cat-009'); // Landscaping → Pool & Garden
    expect(currentCategoryFor('painting')).toBe('cat-000');
    expect(currentCategoryFor(' Landscaping ')).toBe('cat-009');
    expect(currentCategoryFor('handyman')).toBe('cat-000');
    expect(currentCategoryFor('air-conditioning')).toBe('cat-003');
  });

  it('leaves current categories and unknown words alone', () => {
    expect(currentCategoryFor('cat-001')).toBeUndefined();
    expect(currentCategoryFor('cat-016')).toBeUndefined(); // Pest Control stays its own
    expect(currentCategoryFor('cat-015')).toBeUndefined(); // Roofing stays its own
    expect(currentCategoryFor('nonsense')).toBeUndefined();
  });

  it('describes Cleaning in Michael\'s words, in English and Spanish', () => {
    expect(categoryDescription('cat-010', 'en')).toBe('Home cleaning and deep cleaning of sofas, mattresses, carpets and upholstery');
    expect(categoryDescription('cat-010', 'es')).toBe('Limpieza de casa y limpieza profunda de sofás, colchones, alfombras y tapicería');
    expect(categoryDescription('cat-000', 'en')).toMatch(/painting/);
    expect(categoryDescription('cat-004', 'en')).toBeUndefined();
    expect(categoryDescription(undefined, 'en')).toBeUndefined();
  });
});
