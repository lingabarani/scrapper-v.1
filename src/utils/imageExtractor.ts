import type { Page } from 'playwright';
import type { ImageCandidate, PortalConfig, ScrapeTarget } from '../types/metadata.js';
import { absoluteUrl, canonicalImageUrl, isProductUrl, isUsableImageUrl } from './urlSafety.js';
import { logger } from './logger.js';

export interface ScrollStabilizationOptions {
  maxScrolls?: number;
  scrollDelayMs?: number;
  stableImageChecks?: number;
  imageCheckIntervalMs?: number;
}

export async function slowScroll(page: Page, options: ScrollStabilizationOptions = {}): Promise<void> {
  const maxScrolls = Math.max(1, options.maxScrolls ?? Number(process.env.CRAWLER_MAX_SCROLLS ?? 8));
  const scrollDelayMs = Math.max(100, options.scrollDelayMs ?? 500);

  for (let index = 0; index < maxScrolls; index += 1) {
    const reachedEnd = await page.evaluate(() => {
      window.scrollBy(0, Math.floor(window.innerHeight * 0.85));
      return window.scrollY + window.innerHeight >= document.body.scrollHeight - 8;
    });
    await page.waitForTimeout(scrollDelayMs);
    if (reachedEnd) break;
  }

  await waitForImageCountToStabilize(page, options);
}

export async function waitForImageCountToStabilize(page: Page, options: ScrollStabilizationOptions = {}): Promise<number> {
  const stableImageChecks = Math.max(1, options.stableImageChecks ?? 3);
  const imageCheckIntervalMs = Math.max(100, options.imageCheckIntervalMs ?? 700);
  const maxChecks = Math.max(stableImageChecks + 1, Number(process.env.CRAWLER_IMAGE_STABILIZATION_CHECKS ?? 8));
  let previousCount = -1;
  let stableCount = 0;
  let latestCount = 0;

  for (let index = 0; index < maxChecks; index += 1) {
    latestCount = await page.locator('img').count().catch(() => 0);
    if (latestCount === previousCount) stableCount += 1;
    else stableCount = 0;
    if (stableCount >= stableImageChecks) return latestCount;
    previousCount = latestCount;
    await page.waitForTimeout(imageCheckIntervalMs);
  }

  return latestCount;
}

export async function extractImageCandidates(page: Page, portal: PortalConfig, target?: ScrapeTarget): Promise<ImageCandidate[]> {
  const pageUrl = page.url();
  const raw = await page.evaluate((selectors) => {
    const valuesFromSrcset = (srcset: string | null): string[] => {
      if (!srcset) return [];
      return srcset
        .split(',')
        .map((entry) => entry.trim().split(/\s+/)[0])
        .filter(Boolean);
    };

    const cardSelector = [
      '[data-testid*="product" i]',
      '[data-auto-id*="product" i]',
      '[class*="product" i]',
      '[class*="Product" i]',
      '[data-code]',
      'article',
      'li',
    ].join(',');
    const badText = /page doesn'?t exist|we.?re sorry|unavailable|cookie|privacy|subscribe|newsletter|advertisement/i;
    const candidates: Array<{ imageUrl: string; productUrl?: string; altText?: string; productText?: string; breadcrumbText?: string; hasProductContext: boolean }> = [];
    const breadcrumbText = Array.from(
      document.querySelectorAll('[aria-label*="breadcrumb" i], [class*="breadcrumb" i], [data-testid*="breadcrumb" i]'),
    )
      .map((element) => element.textContent?.trim() ?? '')
      .filter(Boolean)
      .join(' ');
    const push = (imageUrl: string | null | undefined, productUrl?: string | null, altText?: string | null, productText?: string | null, hasProductContext = false) => {
      if (!imageUrl) return;
      const text = [altText, productText].filter(Boolean).join(' ');
      if (badText.test(text)) return;
      candidates.push({
        imageUrl,
        productUrl: productUrl ?? undefined,
        altText: altText ?? undefined,
        productText: productText ?? undefined,
        breadcrumbText,
        hasProductContext,
      });
    };

    const preferredImages = selectors
      .flatMap((selector) => Array.from(document.querySelectorAll(selector)))
      .filter((element): element is HTMLImageElement => element instanceof HTMLImageElement);
    const images = preferredImages.length > 0 ? preferredImages : Array.from(document.querySelectorAll('img'));

    for (const image of images) {
      const img = image as HTMLImageElement;
      const anchor = img.closest('a') as HTMLAnchorElement | null;
      const card = img.closest(cardSelector) as HTMLElement | null;
      const productUrl = anchor?.href;
      const productText = [anchor?.textContent, card?.textContent, img.alt].map((value) => value?.trim() ?? '').filter(Boolean).join(' ');
      const hasProductContext = Boolean(anchor || card);
      const attrs = ['src', 'data-src', 'data-original', 'data-image', 'data-lazy-src'];
      push(img.currentSrc, productUrl, img.alt, productText, hasProductContext);
      push(img.src, productUrl, img.alt, productText, hasProductContext);
      for (const attr of attrs) push(img.getAttribute(attr), productUrl, img.alt, productText, hasProductContext);
      for (const url of valuesFromSrcset(img.getAttribute('srcset') ?? img.getAttribute('data-srcset'))) {
        push(url, productUrl, img.alt, productText, hasProductContext);
      }
    }

    for (const source of Array.from(document.querySelectorAll('picture source'))) {
      const parentImage = source.closest('picture')?.querySelector('img') as HTMLImageElement | null;
      const anchor = source.closest('a') as HTMLAnchorElement | null;
      const card = source.closest(cardSelector) as HTMLElement | null;
      const productText = [anchor?.textContent, card?.textContent, parentImage?.alt].map((value) => value?.trim() ?? '').filter(Boolean).join(' ');
      const hasProductContext = Boolean(anchor || card);
      for (const url of valuesFromSrcset(source.getAttribute('srcset') ?? source.getAttribute('data-srcset'))) {
        push(url, anchor?.href, parentImage?.alt, productText, hasProductContext);
      }
    }

    return candidates;
  }, target?.selectors ?? portal.fallbackSelectors);

  const normalized = raw
    .map((item) => ({
      imageUrl: canonicalImageUrl(absoluteUrl(item.imageUrl, pageUrl) ?? ''),
      productUrl: item.productUrl ? absoluteUrl(item.productUrl, pageUrl) : undefined,
      pageUrl,
      altText: item.altText,
      breadcrumbText: item.breadcrumbText,
      productText: item.productText,
      hasProductContext: item.hasProductContext,
    }))
    .filter((item) => isUsableImageUrl(item.imageUrl))
    .filter((item) => !isBadProductText(item.productText ?? item.altText ?? ''));

  const productMatches = normalized.filter((item) => item.productUrl && isProductUrl(item.productUrl, portal));
  const contextualMatches = normalized.filter((item) => item.hasProductContext);
  if (productMatches.length === 0) {
    const debugLinks = await page.evaluate(() =>
      Array.from(document.querySelectorAll('a[href]'))
        .map((link) => (link as HTMLAnchorElement).href)
        .filter(Boolean)
        .slice(0, 20),
    );
    logger.warn('No portal-specific product URLs matched; using image candidates from page', {
      portal: portal.key,
      pageUrl,
      productLinksFound: debugLinks,
    });
  }

  return productMatches.length > 0 ? productMatches : contextualMatches.length > 0 ? contextualMatches : [];
}

function isBadProductText(text: string): boolean {
  return /page doesn'?t exist|we.?re sorry|unavailable|cookie|privacy|subscribe|newsletter|advertisement/i.test(text.toLowerCase());
}
