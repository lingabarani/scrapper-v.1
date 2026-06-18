import type { Category, ImageCandidate, PortalConfig, Position, Subcategory } from '../types/metadata.js';

export interface ClassificationResult {
  category: Category;
  position: Position;
  subcategory: Subcategory;
  garment_type: string;
  out_of_scope_for_ai_analysis: boolean;
}

const categoryPatterns: Array<[Category, RegExp]> = [
  ['kids', /\b(kids?|children|child|boys?|girls?|baby|toddler|junior)\b/i],
  ['women', /\b(women|woman|womens|female|ladies|girls)\b/i],
  ['men', /\b(men|man|mens|male|boys)\b/i],
];

const positionPatterns: Array<[Position, RegExp]> = [
  ['footwear', /\b(shoe|shoes|sneaker|sneakers|boot|boots|sandal|sandals|trainer|trainers|loafer|loafers|heel|heels|footwear)\b/i],
  ['lower_garment', /\b(pant|pants|jeans|trouser|trousers|short|shorts|skirt|leggings|jogger|joggers|bottoms?)\b/i],
  ['upper_garment', /\b(top|shirt|t-shirt|tee|blouse|sweater|sweatshirt|hoodie|jacket|coat|dress|cardigan|blazer|vest|knit|polo)\b/i],
  ['accessories', /\b(accessor(?:y|ies)|bag|handbag|belt|cap|hat|jewel(?:lery|ry)|watch|sunglasses|scarf|wallet|purse|tie|beanie|glove)\b/i],
];

export function classifyCandidate(candidate: ImageCandidate, portal: PortalConfig): ClassificationResult {
  const productText = [candidate.productUrl, candidate.productText, candidate.altText].filter(Boolean).join(' ');
  const breadcrumbText = candidate.breadcrumbText ?? '';
  const pageText = [candidate.pageUrl, portal.name, portal.defaultCategory].filter(Boolean).join(' ');
  const allText = [productText, breadcrumbText, pageText].join(' ');

  const category =
    candidate.categoryHint ??
    categoryFromEntry(candidate, portal) ??
    matchCategory(productText) ??
    matchCategory(breadcrumbText) ??
    matchCategory(pageText) ??
    portal.defaultCategory ??
    'unknown';
  const position =
    candidate.positionHint ??
    matchStrongPosition(productText) ??
    matchStrongPosition(breadcrumbText) ??
    matchPosition(pageText, true) ??
    'unknown';
  const subcategory = candidate.subcategoryHint ?? extractSubcategory(allText, position);

  return {
    category,
    position,
    subcategory,
    garment_type: position === 'unknown' ? '' : position,
    out_of_scope_for_ai_analysis: position === 'accessories' || position === 'unknown' || category === 'unknown',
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

function matchStrongPosition(text: string): Position | undefined {
  return matchPosition(text, false);
}

function matchPosition(text: string, allowWeakAccessories: boolean): Position | undefined {
  const matches = positionPatterns.filter(([position, pattern]) => pattern.test(text) && (allowWeakAccessories || position !== 'accessories'));
  const nonAccessory = matches.find(([position]) => position !== 'accessories');
  return nonAccessory?.[0] ?? matches[0]?.[0];
}

function extractSubcategory(text: string, position: Position): Subcategory {
  if (position === 'footwear') return 'footwear';
  if (position === 'accessories') return 'unknown';
  if (position === 'unknown') return 'unknown';
  const lower = text.toLowerCase();
  if (/\b(underwear|innerwear|sleepwear|briefs|boxers|lingerie|bra|bras|panties|thermal|base layer|baselayer|socks?|pajamas?|pyjamas?|nightwear)\b/i.test(lower)) return 'underwear';
  if (
    /\b(coat|jacket|outerwear|blazer|parka|trench|overcoat|vest|shirt|t-shirt|tee|top|blouse|sweater|sweatshirt|hoodie|cardigan|polo|crop top|bodysuit|dress|jeans|trousers|pants|joggers|leggings|shorts|skirts?|swimwear)\b/i.test(
      lower,
    )
  ) {
    return 'outerwear';
  }
  return 'outerwear';
}
