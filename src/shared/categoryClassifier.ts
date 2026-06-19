import type { Category, ImageCandidate, PortalConfig, Position, Subcategory } from '../types/metadata.js';
import { sanitizeCategory } from './categorySanitizer.js';

export interface ClassificationResult {
  category: Category;
  position: Position;
  subcategory: Subcategory;
  garment_type: 'unknown';
  out_of_scope_for_ai_analysis: boolean;
}

const categoryPatterns: Array<[Category, RegExp]> = [
  ['kids_clothes', /\b(kids?|children|child|boys?|girls?|baby|toddler|junior)\b/i],
  ['women_clothes', /\b(women|woman|womens|female|ladies|girls)\b/i],
  ['men_clothes', /\b(men|man|mens|male|boys)\b/i],
];

export function classifyCandidate(candidate: ImageCandidate, portal: PortalConfig): ClassificationResult {
  const productText = [candidate.productUrl, candidate.productText, candidate.altText].filter(Boolean).join(' ');
  const breadcrumbText = candidate.breadcrumbText ?? '';
  const pageText = [candidate.pageUrl, portal.name, portal.defaultCategory].filter(Boolean).join(' ');

  const category = sanitizeCategory(
    candidate.categoryHint ??
      categoryFromEntry(candidate, portal) ??
      matchCategory(productText) ??
      matchCategory(breadcrumbText) ??
      matchCategory(pageText) ??
      portal.defaultCategory ??
      'unknown',
  );

  return {
    category,
    position: 'unknown',
    subcategory: 'unknown',
    garment_type: 'unknown',
    out_of_scope_for_ai_analysis: false,
  };
}

function categoryFromEntry(candidate: ImageCandidate, portal: PortalConfig): Category | undefined {
  const urls = [candidate.pageUrl, candidate.productUrl].filter(Boolean) as string[];
  for (const url of urls) {
    const match = portal.categoryEntryUrls.find((entry) => url.startsWith(entry.url));
    if (match) return match.category;
  }
  return undefined;
}

function matchCategory(text: string): Category | undefined {
  return categoryPatterns.find(([, pattern]) => pattern.test(text))?.[0];
}
