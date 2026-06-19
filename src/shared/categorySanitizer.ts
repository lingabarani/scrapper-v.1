import type { Category, MetadataRecord } from '../types/metadata.js';

export const allowedCategories = ['men_clothes', 'women_clothes', 'kids_clothes', 'other', 'unknown'] as const satisfies readonly Category[];

export function isAllowedCategory(value: unknown): value is Category {
  return typeof value === 'string' && (allowedCategories as readonly string[]).includes(value);
}

export function sanitizeCategory(value: unknown): Category {
  return isAllowedCategory(value) ? value : 'unknown';
}

export function sanitizeMetadataRecord(record: MetadataRecord): MetadataRecord {
  return {
    ...record,
    category: sanitizeCategory(record.category),
    position: 'unknown',
    subcategory: 'unknown',
    garment_type: 'unknown',
  };
}
