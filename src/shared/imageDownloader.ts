import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { APIRequestContext } from 'playwright';
import type { Category, ImageCandidate, MetadataRecord, PortalConfig } from '../types/metadata.js';
import { classifyCandidate } from './categoryClassifier.js';
import { ensureImageOutput, s3ImageKey } from '../utils/fileManager.js';
import { randomDelay } from '../utils/delay.js';
import { logger } from '../utils/logger.js';
import { addImageToRegistry, lookupImage } from './imageRegistry.js';
import { applyAiEligibility } from './aiEligibility.js';
import { classifyBlockedPage } from './blockedPageClassifier.js';
import { sanitizeCategory } from './categorySanitizer.js';
import { outOfScopeReasonForCandidate } from './clothingScopeFilter.js';

const userAgent =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';
const seenHashes = new Set<string>();
const firstImageIdByHash = new Map<string, string>();

interface DownloadResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  buffer: Buffer;
}

export interface DownloadContext {
  runId: string;
  week: string;
  saveNewImages?: boolean;
}

export function resetImageDedupe(): void {
  seenHashes.clear();
  firstImageIdByHash.clear();
}

export async function downloadImage(
  portal: PortalConfig,
  candidate: ImageCandidate,
  requestContext?: APIRequestContext,
  cookieHeader?: string,
  context?: DownloadContext,
): Promise<MetadataRecord> {
  const runId = context?.runId ?? '';
  const week = context?.week ?? '';
  const minDelay = Number(process.env.DOWNLOAD_MIN_DELAY_MS ?? 750);
  const maxDelay = Number(process.env.DOWNLOAD_MAX_DELAY_MS ?? 2500);
  let lastRecord: MetadataRecord | undefined;
  const outOfScopeReason = outOfScopeReasonForCandidate(candidate);
  if (outOfScopeReason) {
    return createSkippedOutOfScopeRecord(portal, candidate, runId, week, outOfScopeReason);
  }

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await randomDelay(minDelay, maxDelay);
    const method = portal.key === 'asos' && requestContext ? 'playwright-request' : 'fetch';
    const record = await attemptDownload(portal, candidate, method, attempt, requestContext, cookieHeader, runId, week, context?.saveNewImages ?? true);
    if (isTerminalStatus(record.download_status)) return record;
    lastRecord = record;
    logger.warn('Image download failed', {
      portal: portal.key,
      pageUrl: candidate.pageUrl,
      productUrl: candidate.productUrl ?? '',
      imageUrl: candidate.imageUrl,
      attempt,
      httpStatus: record.http_status || '',
      errorMessage: record.error_message,
    });

    if (method === 'playwright-request') {
      const fallback = await attemptDownload(portal, candidate, 'fetch', attempt, requestContext, cookieHeader, runId, week, context?.saveNewImages ?? true);
      if (isTerminalStatus(fallback.download_status)) return fallback;
      lastRecord = fallback;
    }
  }

  return lastRecord ?? baseRecord(portal, candidate, runId, week, 'failed', 3, 'unknown failure');
}

export function createSkippedOutOfScopeRecord(
  portal: PortalConfig,
  candidate: ImageCandidate,
  runId: string,
  week: string,
  reason: string,
): MetadataRecord {
  return {
    ...baseRecord(portal, candidate, runId, week, 'skipped_out_of_scope', 0, `out of scope: ${reason}`, 0, candidate.categoryHint),
    out_of_scope_for_ai_analysis: true,
    in_scope_for_trend_analysis: false,
    counted_toward_portal_target: false,
    ai_eligible: false,
    ai_ineligibility_reason: 'out_of_scope',
    ai_exclusion_reason: 'out_of_scope',
  };
}

async function attemptDownload(
  portal: PortalConfig,
  candidate: ImageCandidate,
  method: string,
  attempt: number,
  requestContext: APIRequestContext | undefined,
  cookieHeader: string | undefined,
  runId: string,
  week: string,
  saveNewImages: boolean,
): Promise<MetadataRecord> {
  try {
    const headers = browserHeaders(portal.referer ?? candidate.pageUrl, cookieHeader);
    const response =
      method === 'playwright-request' && requestContext
        ? await playwrightDownload(requestContext, candidate.imageUrl, headers)
        : await fetchDownload(candidate.imageUrl, headers);

    const contentType = response.headers['content-type'] ?? '';
    if (!response.ok) {
      return baseRecord(portal, candidate, runId, week, 'failed', attempt, `HTTP ${response.status}`, response.status);
    }
    if (isInvalidContent(contentType)) {
      return baseRecord(portal, candidate, runId, week, 'failed', attempt, 'invalid content type', response.status);
    }
    if (response.buffer.length === 0) {
      return baseRecord(portal, candidate, runId, week, 'failed', attempt, 'empty response', response.status);
    }
    if (looksLikeText(response.buffer)) {
      return baseRecord(portal, candidate, runId, week, 'failed', attempt, 'response body is text-like', response.status);
    }

    const imageHash = createHash('sha256').update(response.buffer).digest('hex');
    const classification = classifyCandidate(candidate, portal);
    const category = sanitizeCategory(classification.category);
    const detectedExtension = extensionFromContentType(contentType) ?? extensionFromUrl(candidate.imageUrl) ?? '.jpg';
    const fileName = imageFileName(portal.name, category, imageHash, detectedExtension);
    const s3Key = s3ImageKey(week, portal.name, category, fileName);
    const dimensions = imageDimensions(response.buffer, detectedExtension);
    const downloadedAt = new Date();
    const firstImageId = firstImageIdByHash.get(imageHash) ?? '';

    if (seenHashes.has(imageHash)) {
      logger.info('Duplicate image skipped', {
        portal: portal.key,
        imageHash,
        imageUrl: candidate.imageUrl,
        duplicateOf: firstImageId,
        duplicate_debug_reason: 'current_run_sha256_match_before_save',
      });
      return applyAiEligibility({
        ...baseRecord(
          portal,
          candidate,
          runId,
          week,
          'skipped_duplicate_current_run',
          attempt,
          '',
          response.status,
          category,
        ),
        image_id: imageHash,
        s3_image_key: s3Key,
        category,
        position: 'unknown',
        subcategory: 'unknown',
        garment_type: 'unknown',
        file_name: fileName,
        file_extension: detectedExtension.replace(/^\./, ''),
        file_size_bytes: response.buffer.length,
        image_width_pixels: dimensions.width,
        image_height_pixels: dimensions.height,
        resolution_check_pass: resolutionCheckPass(dimensions.width, dimensions.height),
        is_duplicate: true,
        is_new_image: false,
        already_seen_previous_week: false,
        duplicate_of: firstImageId,
        first_seen_week: week,
        out_of_scope_for_ai_analysis: classification.out_of_scope_for_ai_analysis,
        date_downloaded: datePart(downloadedAt),
        timestamp_downloaded: timestampPart(downloadedAt),
      });
    }

    const registryEntry = await lookupImage(imageHash);
    if (registryEntry) {
      logger.info('Duplicate image skipped', {
        portal: portal.key,
        imageHash,
        imageUrl: candidate.imageUrl,
        duplicateOf: registryEntry.image_id,
        originalLocalPath: registryEntry.original_local_path,
        duplicate_debug_reason: 'registry_sha256_match_before_save',
      });
      return applyAiEligibility({
        ...baseRecord(
          portal,
          candidate,
          runId,
          week,
          'skipped_previous_week_duplicate',
          attempt,
          '',
          response.status,
          category,
        ),
        image_id: imageHash,
        local_file_path: registryEntry.original_local_path,
        s3_image_key: registryEntry.original_s3_key,
        category,
        position: 'unknown',
        subcategory: 'unknown',
        garment_type: 'unknown',
        file_name: fileNameFromPath(registryEntry.original_local_path) || fileNameFromPath(registryEntry.original_s3_key),
        file_extension:
          extensionFromPath(registryEntry.original_local_path) ||
          extensionFromPath(registryEntry.original_s3_key) ||
          detectedExtension.replace(/^\./, ''),
        file_size_bytes: response.buffer.length,
        image_width_pixels: dimensions.width,
        image_height_pixels: dimensions.height,
        resolution_check_pass: resolutionCheckPass(dimensions.width, dimensions.height),
        is_duplicate: true,
        is_new_image: false,
        already_seen_previous_week: true,
        duplicate_of: registryEntry.image_id,
        first_seen_week: registryEntry.first_seen_week,
        out_of_scope_for_ai_analysis: classification.out_of_scope_for_ai_analysis,
        date_downloaded: datePart(downloadedAt),
        timestamp_downloaded: timestampPart(downloadedAt),
      });
    }

    seenHashes.add(imageHash);
    firstImageIdByHash.set(imageHash, imageHash);
    if (!saveNewImages) {
      logger.info('Unique image not saved', {
        portal: portal.key,
        imageHash,
        imageUrl: candidate.imageUrl,
        duplicate_debug_reason: 'target_quota_already_satisfied_for_week',
      });
      return baseRecord(
        portal,
        candidate,
        runId,
        week,
        'failed',
        attempt,
        'target quota already satisfied for week; unique image not saved',
        response.status,
        category,
      );
    }

    const outputDir = await ensureImageOutput(week, portal.name, category);
    const localPath = path.join(outputDir, fileName);
    await writeFile(localPath, response.buffer);
    await addImageToRegistry({
      image_id: imageHash,
      sha256: imageHash,
      first_seen_week: week,
      first_seen_portal: portal.name,
      first_seen_image_url: candidate.imageUrl,
      original_local_path: localPath,
      original_s3_key: s3Key,
      first_seen_timestamp: timestampPart(downloadedAt),
    });

    return applyAiEligibility({
      ...baseRecord(portal, candidate, runId, week, 'success', attempt, '', response.status, category),
      image_id: imageHash,
      local_file_path: localPath,
      s3_image_key: s3Key,
      category,
      position: 'unknown',
      subcategory: 'unknown',
      garment_type: 'unknown',
      file_name: fileName,
      file_extension: detectedExtension.replace(/^\./, ''),
      file_size_bytes: response.buffer.length,
      image_width_pixels: dimensions.width,
      image_height_pixels: dimensions.height,
      resolution_check_pass: resolutionCheckPass(dimensions.width, dimensions.height),
      is_duplicate: false,
      is_new_image: true,
      already_seen_previous_week: false,
      duplicate_of: '',
      first_seen_week: week,
      out_of_scope_for_ai_analysis: classification.out_of_scope_for_ai_analysis,
      date_downloaded: datePart(downloadedAt),
      timestamp_downloaded: timestampPart(downloadedAt),
    });
  } catch (error) {
    return baseRecord(
      portal,
      candidate,
      runId,
      week,
      'failed',
      attempt,
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function playwrightDownload(
  requestContext: APIRequestContext,
  imageUrl: string,
  headers: Record<string, string>,
): Promise<DownloadResponse> {
  const response = await requestContext.get(imageUrl, { headers, timeout: 45_000 });
  return {
    status: response.status(),
    ok: response.ok(),
    headers: response.headers(),
    buffer: Buffer.from(await response.body()),
  };
}

async function fetchDownload(imageUrl: string, headers: Record<string, string>): Promise<DownloadResponse> {
  const response = await fetch(imageUrl, { headers });
  return {
    status: response.status,
    ok: response.ok,
    headers: Object.fromEntries(response.headers.entries()),
    buffer: Buffer.from(await response.arrayBuffer()),
  };
}

function baseRecord(
  portal: PortalConfig,
  candidate: ImageCandidate,
  runId: string,
  week: string,
  status: MetadataRecord['download_status'],
  retryCount: number,
  errorMessage: string,
  httpStatus = 0,
  category?: Category,
): MetadataRecord {
  const classification = category ? undefined : classifyCandidate(candidate, portal);
  const resolvedCategory = sanitizeCategory(category ?? classification?.category ?? 'unknown');
  const now = new Date();
  return applyAiEligibility({
    image_id: '',
    scraper_run_id: runId,
    week,
    portal: portal.name,
    category: resolvedCategory,
    position: 'unknown',
    subcategory: 'unknown',
    garment_type: 'unknown',
    product_name: candidate.productText ?? candidate.altText ?? '',
    brand: portal.label,
    source_page_url: candidate.productUrl ?? candidate.pageUrl,
    image_url: candidate.imageUrl,
    local_file_path: '',
    s3_image_key: '',
    file_name: '',
    file_extension: '',
    file_size_bytes: 0,
    image_width_pixels: 0,
    image_height_pixels: 0,
    resolution_check_pass: false,
    download_status: status,
    http_status: httpStatus,
    is_duplicate: status === 'skipped_duplicate_current_run' || status === 'skipped_previous_week_duplicate',
    is_new_image: false,
    already_seen_previous_week: status === 'skipped_previous_week_duplicate',
    duplicate_of: '',
    first_seen_week: '',
    retry_count: retryCount,
    blocked_status: classifyBlockedPage({
      http_status: httpStatus,
      body_snippet: errorMessage,
      final_url: candidate.imageUrl,
      portal,
    }),
    out_of_scope_for_ai_analysis: false,
    ai_eligible: false,
    ai_ineligibility_reason: '',
    ai_exclusion_reason: '',
    error_message: errorMessage,
    date_downloaded: datePart(now),
    timestamp_downloaded: timestampPart(now),
  });
}

function isTerminalStatus(status: MetadataRecord['download_status']): boolean {
  return (
    status === 'success' ||
    status === 'skipped_out_of_scope' ||
    status === 'skipped_duplicate' ||
    status === 'skipped_duplicate_current_run' ||
    status === 'skipped_previous_week_duplicate'
  );
}

function fileNameFromPath(value: string): string {
  return value.split(/[\\/]/).pop() ?? '';
}

function extensionFromPath(value: string): string {
  const match = fileNameFromPath(value).match(/\.([a-z0-9]+)$/i);
  return match?.[1].toLowerCase() ?? '';
}

function imageFileName(portal: string, category: Category, imageHash: string, extension: string): string {
  const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, '');
  const cleanExt = extension.startsWith('.') ? extension.slice(1) : extension;
  return `${portal}_${category}_${imageHash.slice(0, 8)}_${timestamp}.${cleanExt}`;
}

function browserHeaders(referer: string, cookieHeader?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': userAgent,
    Referer: referer,
    Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9,es;q=0.8',
  };
  if (cookieHeader) headers.Cookie = cookieHeader;
  return headers;
}

function isInvalidContent(contentType: string): boolean {
  const lower = contentType.toLowerCase();
  return lower.includes('text/html') || lower.includes('application/json') || lower.includes('image/svg');
}

function looksLikeText(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
  return sample.startsWith('<!doctype') || sample.startsWith('<html') || sample.startsWith('{') || sample.startsWith('<svg');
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

function imageDimensions(buffer: Buffer, extension: string): { width: number; height: number } {
  if (buffer.length >= 24 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (extension === '.jpg' || extension === '.jpeg') return jpegDimensions(buffer);
  if (extension === '.webp') return webpDimensions(buffer);
  return { width: 0, height: 0 };
}

function jpegDimensions(buffer: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) break;
    const marker = buffer[offset + 1];
    const length = buffer.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return { width: 0, height: 0 };
}

function webpDimensions(buffer: Buffer): { width: number; height: number } {
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') return { width: 0, height: 0 };
  const type = buffer.toString('ascii', 12, 16);
  if (type === 'VP8X' && buffer.length >= 30) {
    return {
      width: 1 + buffer.readUIntLE(24, 3),
      height: 1 + buffer.readUIntLE(27, 3),
    };
  }
  if (type === 'VP8 ' && buffer.length >= 30) {
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }
  return { width: 0, height: 0 };
}

function resolutionCheckPass(width: number, height: number): boolean {
  return width >= 300 && height >= 300;
}

function datePart(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function timestampPart(date: Date): string {
  return date.toISOString();
}
