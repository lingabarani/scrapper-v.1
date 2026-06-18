import { createHash } from 'node:crypto';

const seen = new Set<string>();

export function uniqueByUrl<T extends { imageUrl: string }>(items: T[], seenUrls = seen): T[] {
  const unique: T[] = [];
  for (const item of items) {
    const key = normalizeImageUrl(item.imageUrl);
    if (!key || seenUrls.has(key)) continue;
    seenUrls.add(key);
    unique.push(item);
  }
  return unique;
}

export function stableImageFileName(portal: string, imageUrl: string, contentType?: string): string {
  const ext = extensionFromContentType(contentType) ?? extensionFromUrl(imageUrl) ?? '.jpg';
  const hash = createHash('sha1').update(imageUrl).digest('hex').slice(0, 16);
  return `${portal}-${hash}${ext}`;
}

function normalizeImageUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function extensionFromUrl(imageUrl: string): string | undefined {
  try {
    const ext = new URL(imageUrl).pathname.match(/\.(jpe?g|png|webp|avif|gif)$/i)?.[0];
    return ext?.toLowerCase();
  } catch {
    return undefined;
  }
}

function extensionFromContentType(contentType?: string): string | undefined {
  if (!contentType) return undefined;
  if (contentType.includes('jpeg')) return '.jpg';
  if (contentType.includes('png')) return '.png';
  if (contentType.includes('webp')) return '.webp';
  if (contentType.includes('avif')) return '.avif';
  if (contentType.includes('gif')) return '.gif';
  return undefined;
}
