import type { PortalConfig } from '../types/metadata.js';

export function isExpectedHostname(url: string, portal: PortalConfig): boolean {
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, '');
    return portal.expectedHostnames.some((expected) => hostname === expected.replace(/^www\./, ''));
  } catch {
    return false;
  }
}

export function isProductUrl(url: string, portal: PortalConfig): boolean {
  try {
    const parsed = new URL(url);
    return isExpectedHostname(url, portal) && portal.productPathPatterns.some((pattern) => pattern.test(parsed.pathname));
  } catch {
    return false;
  }
}

export function absoluteUrl(value: string, baseUrl: string): string | undefined {
  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return undefined;
  }
}

export function canonicalImageUrl(url: string): string {
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(imwidth|wid|width|hei|height|fit|crop|q|quality|format)$/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

export function isUsableImageUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  if (!lower) return false;
  if (lower.startsWith('data:') || lower.startsWith('blob:')) return false;
  if (lower.length > 2048) return false;
  if (lower.includes('placeholder') || lower.includes('spacer') || lower.includes('pixel')) return false;
  if (lower.includes('transparent-background') || lower.includes('/transparent') || lower.includes('/null')) return false;
  if (lower.includes('onetrust') || lower.includes('cookie') || lower.includes('consent')) return false;
  if (lower.includes('trx-hub.com') || lower.includes('/i/x/i.png')) return false;
  if (lower.includes('logo')) return false;
  // Reject SVGs by pathname (handles URLs with query strings like image.svg?ts=123)
  try {
    const pathname = new URL(lower).pathname.toLowerCase();
    if (pathname.endsWith('.svg')) return false;
  } catch {
    if (lower.endsWith('.svg')) return false;
  }
  return /^https?:\/\//i.test(lower);
}
