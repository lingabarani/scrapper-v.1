import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { PlaywrightCrawler } from 'crawlee';
import type { Category, ImageCandidate, MetadataRecord, PortalConfig, PortalRunSummary, RunnerOptions, ScrapeTarget } from '../types/metadata.js';
import { portalKeys, portals } from '../config/portals.js';
import { createSkippedOutOfScopeRecord, downloadImage, resetImageDedupe } from './imageDownloader.js';
import { extractImageCandidates, slowScroll } from '../utils/imageExtractor.js';
import { writeMetadataFiles } from './metadataWriter.js';
import { ensurePortalOutput, portalMetadataPath, rawImagesDir } from '../utils/fileManager.js';
import { uniqueByUrl } from '../utils/dedupe.js';
import { logger } from '../utils/logger.js';
import { robotsAllowed } from '../utils/robots.js';
import { randomDelay } from '../utils/delay.js';
import { applyAiEligibility } from './aiEligibility.js';
import { generateCoverageAudit } from '../reports/coverageAudit.js';
import { generateDuplicateDebugReport } from '../reports/duplicateDebug.js';
import { generateIngestionSummary } from '../reports/ingestionSummary.js';
import { createPortalTargetTracker, emptyBucketCounts, isSuccessfulInScopeRecord } from './targetTracker.js';
import { classifyBlockedPage, isTerminalBlockedStatus, type BlockedPageStatus } from './blockedPageClassifier.js';
import { capturePlaywrightFailureDiagnostics, saveFailureDiagnostics } from './failureDiagnostics.js';
import { backoffForBlockedStatus, pacePortalRequest } from './requestPacing.js';
import { sanitizeCategory, sanitizeMetadataRecord } from './categorySanitizer.js';
import { outOfScopeReasonForCandidate } from './clothingScopeFilter.js';

export async function runPortals(options: RunnerOptions): Promise<PortalRunSummary[]> {
  const runId = randomUUID();
  const week = isoWeek(new Date());
  const selected = options.portal === 'all' ? portalKeys : [options.portal];
  const summaries: PortalRunSummary[] = [];
  const allRecords: MetadataRecord[] = [];
  resetImageDedupe();

  for (const key of selected) {
    try {
      const result = await runPortal(portals[key], options, { runId, week, resetDedupe: false });
      summaries.push(result.summary);
      allRecords.push(...result.records);
    } catch (error) {
      logger.error('Portal failed; continuing with next portal', {
        portal: key,
        error: error instanceof Error ? error.message : String(error),
      });
      const failureRecord = failedPortalRecord(portals[key], runId, week, error);
      const failure = failedPortalSummary(key, runId, week, error);
      allRecords.push(failureRecord);
      summaries.push(failure);
    }
  }

  await safeWriteMetadataFiles(week, allRecords);
  logger.info('Metadata files written', { week, records: allRecords.length });
  await safeGenerateReports(week);
  return summaries;
}

export async function runPortal(
  portal: PortalConfig,
  options: RunnerOptions,
  context?: { runId?: string; week?: string; resetDedupe?: boolean },
): Promise<PortalRunSummary & { summary: PortalRunSummary; records: MetadataRecord[] }> {
  const runId = context?.runId ?? randomUUID();
  const week = context?.week ?? isoWeek(new Date());
  if (context?.resetDedupe !== false) resetImageDedupe();

  if (portal.key === 'mango') {
    return runMangoHttpPortal(portal, options, runId, week);
  }

  await ensurePortalOutput(portal.name, week);
  const records: MetadataRecord[] = [];
  const targetTracker = createPortalTargetTracker(portal.name, maxImages(portal, options));
  const seenImageUrls = new Set<string>();
  const startEntries = startEntriesFor(portal, options.startUrl, maxImages(portal, options));
  const allowedEntries: Array<ScrapeTarget & { targetId: string }> = [];
  let blockedPages = 0;

  for (const [index, entry] of startEntries.entries()) {
    if (await robotsAllowed(entry.url)) allowedEntries.push(entry);
    else {
      logger.warn('Robots.txt disallowed start URL', { portal: portal.key, url: entry.url });
      records.push(failedPageRecord(portal, entry.url, runId, week, new Error('Robots.txt disallowed start URL'), false, entry));
    }
  }

  if (allowedEntries.length === 0 && records.length === 0) {
    records.push(failedPageRecord(portal, portal.baseUrl, runId, week, new Error('No allowed start URLs after robots checks'), false));
  }

  let imagesFound = 0;
  const targetTerminalCounts = new Map<string, number>();
  const crawler = new PlaywrightCrawler({
    maxConcurrency: Number(process.env.CRAWLER_MAX_CONCURRENCY ?? 1),
    requestHandlerTimeoutSecs: Number(process.env.CRAWLER_REQUEST_TIMEOUT_SECS ?? 120),
    navigationTimeoutSecs: Number(process.env.CRAWLER_NAVIGATION_TIMEOUT_SECS ?? 60),
    maxRequestRetries: Number(process.env.CRAWLER_MAX_REQUEST_RETRIES ?? 2),
    useSessionPool: true,
    persistCookiesPerSession: true,
    sessionPoolOptions: {
      maxPoolSize: Number(process.env.CRAWLER_SESSION_POOL_SIZE ?? portal.sessionPoolSize ?? 4),
      sessionOptions: {
        maxUsageCount: Number(process.env.CRAWLER_SESSION_MAX_USAGE_COUNT ?? portal.sessionMaxUsageCount ?? 20),
      },
    },
    launchContext: {
      launchOptions: {
        headless: process.env.CRAWLER_HEADLESS?.toLowerCase() !== 'false',
      },
    },
    preNavigationHooks: [
      async ({ page }) => {
        await page.setExtraHTTPHeaders({
          'Accept-Language': 'en-US,en;q=0.9',
          'Upgrade-Insecure-Requests': '1',
        });
      },
    ],
    requestHandler: async ({ page, request, response, session }) => {
      if (targetTracker.isComplete()) return;
      await pacePortalRequest(request.url, {
        portal: portal.key,
        minDelayMs: portal.minDelayMs,
        maxDelayMs: portal.maxDelayMs,
      });
      logger.info('Opening portal page', { portal: portal.key, url: request.url });
      // For JS-heavy portals (Zara, Revolve, H&M, Shein), wait for network to idle
      // so the product grid has time to render via JS/API calls
      const jsHeavyPortals = ['zara', 'revolve', 'hm', 'shein', 'mango', 'hbx'];
      if (jsHeavyPortals.includes(portal.key)) {
        await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => page.waitForLoadState('domcontentloaded'));
        await page.waitForTimeout(4000);
      } else {
        await page.waitForLoadState('domcontentloaded');
        await page.waitForTimeout(2500);
      }
      const target = request.userData.target as ScrapeTarget & { targetId: string };
      const pageText = await bodyText(page);
      const pageTitle = await page.title().catch(() => '');
      const blockedStatus = classifyBlockedPage({
        http_status: response?.status(),
        page_title: pageTitle,
        final_url: page.url(),
        body_snippet: pageText.slice(0, 2000),
        portal,
      });

      if (blockedStatus !== 'none') {
        blockedPages += 1;
        await capturePlaywrightFailureDiagnostics(page, {
          week,
          portal: portal.name,
          blockedStatus,
          reason: `Blocked or unavailable page detected (${blockedStatus})`,
          retryCount: request.retryCount,
          pageTitle,
          bodySnippet: pageText.slice(0, 2000),
        });
        if (isTerminalBlockedStatus(blockedStatus)) {
          request.noRetry = true;
          records.push(failedPageRecord(portal, request.url, runId, week, new Error(`Blocked page detected: ${blockedStatus}`), true, target, blockedStatus));
          return;
        }
        if (shouldRetryBlockedRequest(blockedStatus, request.retryCount)) {
          session?.markBad();
          session?.retire();
          await backoffForBlockedStatus(blockedStatus, request.retryCount);
          throw new Error(`Retryable blocked page detected: ${blockedStatus}`);
        }
        request.noRetry = true;
        records.push(failedPageRecord(portal, request.url, runId, week, new Error(`Blocked page detected: ${blockedStatus}`), true, target, blockedStatus));
        return;
      }
      await slowScroll(page, {
        maxScrolls: maxScrollsForPortal(portal),
        stableImageChecks: portal.imageStabilizationRounds,
      });
      await page.waitForTimeout(1000);

      const categoryHint = sanitizeCategory(target.category);
      const targetQuota = target.maxImages ?? perTargetQuota(maxImages(portal, options), startEntries.length);
      const targetDone = targetTerminalCounts.get(target.targetId) ?? 0;
      const candidates = uniqueByUrl(await extractImageCandidates(page, portal, target), seenImageUrls).map((candidate) => ({
        ...candidate,
        categoryHint,
      }));
      imagesFound += candidates.length;
      logger.info('Image candidates extracted', {
        portal: portal.key,
        category: categoryHint,
        count: candidates.length,
        targetQuota,
      });
      if (candidates.length === 0) {
        records.push(failedPageRecord(portal, request.url, runId, week, new Error('No valid product images found for target'), false, target));
        return;
      }

      for (const candidate of candidates) {
        if (targetTracker.isComplete()) break;
        const currentTargetDone = targetTerminalCounts.get(target.targetId) ?? targetDone;
        if (currentTargetDone >= targetQuota) break;
        const outOfScopeReason = outOfScopeReasonForCandidate(candidate);
        if (outOfScopeReason) {
          const record = createSkippedOutOfScopeRecord(portal, candidate, runId, week, outOfScopeReason);
          records.push(record);
          targetTracker.update(record);
          continue;
        }
        const cookieHeader = await cookieHeaderFor(page.context(), candidate.imageUrl);
        const targetAlreadySatisfied = await existingTargetImageCount(week, portal.name, categoryHint) >= targetQuota;
        const record = await downloadImage(portal, candidate, page.context().request, cookieHeader, {
          runId,
          week,
          saveNewImages: !targetAlreadySatisfied,
        });
        records.push(record);
        targetTracker.update(record);
        if (isSuccessfulInScopeRecord(record)) {
          targetTerminalCounts.set(target.targetId, currentTargetDone + 1);
        }
        if (targetAlreadySatisfied) {
          targetTerminalCounts.set(target.targetId, targetQuota);
        }
      }
    },
    failedRequestHandler: async ({ request }, error) => {
      const target = request.userData.target as (ScrapeTarget & { targetId: string }) | undefined;
      blockedPages += isBlockedError(error, portal) ? 1 : 0;
      records.push(failedPageRecord(portal, request.url, runId, week, error, isBlockedError(error, portal), target));
    },
  });

  await crawler.run(allowedEntries.map((entry) => ({ url: entry.url, userData: { target: entry } })));
  const summary = summaryFromRecords(portal, runId, week, imagesFound, blockedPages, records, targetTracker.progress);
  logger.info('Portal completed', summary);
  return Object.assign(summary, { summary, records });
}

async function runMangoHttpPortal(
  portal: PortalConfig,
  options: RunnerOptions,
  runId: string,
  week: string,
): Promise<PortalRunSummary & { summary: PortalRunSummary; records: MetadataRecord[] }> {
  await ensurePortalOutput(portal.name, week);
  const records: MetadataRecord[] = [];
  const targetTracker = createPortalTargetTracker(portal.name, maxImages(portal, options));
  const seenImageUrls = new Set<string>();
  const startEntries = startEntriesFor(portal, options.startUrl, maxImages(portal, options));
  const allowedEntries: Array<ScrapeTarget & { targetId: string }> = [];
  let blockedPages = 0;
  let imagesFound = 0;
  const targetTerminalCounts = new Map<string, number>();

  for (const entry of startEntries) {
    if (await robotsAllowed(entry.url)) allowedEntries.push(entry);
    else {
      logger.warn('Robots.txt disallowed start URL', { portal: portal.key, url: entry.url });
      records.push(failedPageRecord(portal, entry.url, runId, week, new Error('Robots.txt disallowed start URL'), false, entry));
    }
  }

  if (allowedEntries.length === 0 && records.length === 0) {
    records.push(failedPageRecord(portal, portal.baseUrl, runId, week, new Error('No allowed start URLs after robots checks'), false));
  }

  for (const entry of allowedEntries) {
    if (targetTracker.isComplete()) break;
    await randomDelay(1500, 3500);
    logger.info('Opening Mango catalog page', { portal: portal.key, url: entry.url });

    try {
      await pacePortalRequest(entry.url, {
        portal: portal.key,
        minDelayMs: portal.minDelayMs,
        maxDelayMs: portal.maxDelayMs,
      });
      const response = await fetch(entry.url, { headers: mangoCatalogHeaders(portal, entry.url) });
      const html = await response.text();
      const blockedStatus = classifyBlockedPage({
        http_status: response.status,
        page_title: titleFromHtml(html),
        final_url: response.url || entry.url,
        body_snippet: html.slice(0, 2000),
        portal,
      });
      if (!response.ok || blockedStatus !== 'none' || isMangoBlockedHtml(html, response.status)) {
        const blocked = blockedStatus !== 'none' || response.status === 403 || isMangoBlockedHtml(html, response.status);
        blockedPages += blocked ? 1 : 0;
        if (blocked) {
          await saveFailureDiagnostics({
            week,
            portal: portal.name,
            blockedStatus: blockedStatus === 'none' ? 'access_denied' : blockedStatus,
            finalUrl: response.url || entry.url,
            pageTitle: titleFromHtml(html),
            bodySnippet: html.slice(0, 2000),
            html,
            reason: `Mango catalog HTTP ${response.status}`,
            retryCount: 0,
          });
          await backoffForBlockedStatus(blockedStatus === 'none' ? 'access_denied' : blockedStatus, 0);
        }
        records.push(
          failedPageRecord(
            portal,
            entry.url,
            runId,
            week,
            new Error(`Mango catalog HTTP ${response.status}${blocked ? ' blocked' : ''}`),
            blocked,
            entry,
            blocked ? (blockedStatus === 'none' ? 'access_denied' : blockedStatus) : 'none',
          ),
        );
        continue;
      }

      const targetQuota = entry.maxImages ?? perTargetQuota(maxImages(portal, options), startEntries.length);
      const targetDone = targetTerminalCounts.get(entry.targetId) ?? 0;
      const candidates = uniqueByUrl(extractMangoCandidatesFromHtml(html, response.url || entry.url), seenImageUrls).map((candidate) => ({
        ...candidate,
        categoryHint: sanitizeCategory(entry.category),
      }));
      imagesFound += candidates.length;
      logger.info('Image candidates extracted', {
        portal: portal.key,
        category: entry.category,
        count: candidates.length,
        targetQuota,
        extractionMode: 'mango-http-catalog',
      });

      if (candidates.length === 0) {
        records.push(failedPageRecord(portal, entry.url, runId, week, new Error('No valid product images found for target'), false, entry));
        continue;
      }

      for (const candidate of candidates) {
        if (targetTracker.isComplete()) break;
        const currentTargetDone = targetTerminalCounts.get(entry.targetId) ?? targetDone;
        if (currentTargetDone >= targetQuota) break;
        const outOfScopeReason = outOfScopeReasonForCandidate(candidate);
        if (outOfScopeReason) {
          const record = createSkippedOutOfScopeRecord(portal, candidate, runId, week, outOfScopeReason);
          records.push(record);
          targetTracker.update(record);
          continue;
        }
        const record = await downloadImage(portal, candidate, undefined, undefined, {
          runId,
          week,
          saveNewImages: true,
        });
        records.push(record);
        targetTracker.update(record);
        if (isSuccessfulInScopeRecord(record)) {
          targetTerminalCounts.set(entry.targetId, currentTargetDone + 1);
        }
      }
    } catch (error) {
      const blocked = isBlockedError(error, portal);
      blockedPages += blocked ? 1 : 0;
      records.push(failedPageRecord(portal, entry.url, runId, week, error, blocked, entry, blocked ? isBlockedMessageStatus(error, portal) : 'none'));
    }
  }

  const summary = summaryFromRecords(portal, runId, week, imagesFound, blockedPages, records, targetTracker.progress);
  logger.info('Portal completed', summary);
  return Object.assign(summary, { summary, records });
}

function extractMangoCandidatesFromHtml(html: string, pageUrl: string): ImageCandidate[] {
  const candidates: ImageCandidate[] = [];
  const seen = new Set<string>();
  const imageByProductColor = mangoImageUrlMap(html);
  const productHrefPattern = /href="([^"]*\/p\/[^"]+?\/(\d{8})\/([a-z0-9]{2})\/\d+[^"]*)"/gi;
  let match: RegExpExecArray | null;

  while ((match = productHrefPattern.exec(html)) !== null) {
    const productUrl = absoluteHtmlUrl(decodeHtml(match[1]), pageUrl);
    const productId = match[2];
    const colorId = match[3].toUpperCase();
    const key = `${productId}:${colorId}`;
    const imageUrl = imageByProductColor.get(key);
    if (!productUrl || !imageUrl || seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      imageUrl,
      productUrl,
      pageUrl,
      productText: productNameFromMangoUrl(productUrl),
      altText: productNameFromMangoUrl(productUrl),
      breadcrumbText: breadcrumbFromMangoUrl(pageUrl),
    });
  }

  if (candidates.length > 0) return candidates;

  const itemPattern = /"productId":"(\d{8})"[\s\S]{0,160}?"colorId":"([a-z0-9]{2})"|\"colorId\":\"([a-z0-9]{2})\"[\s\S]{0,160}?\"productId\":\"(\d{8})\"/gi;
  while ((match = itemPattern.exec(html)) !== null) {
    const productId = match[1] ?? match[4];
    const colorId = (match[2] ?? match[3]).toUpperCase();
    const key = `${productId}:${colorId}`;
    const imageUrl = imageByProductColor.get(key);
    if (!imageUrl || seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      imageUrl,
      pageUrl,
      productText: `Mango product ${productId}`,
      altText: `Mango product ${productId}`,
      breadcrumbText: breadcrumbFromMangoUrl(pageUrl),
    });
  }

  return candidates;
}

function mangoImageUrlMap(html: string): Map<string, string> {
  const images = new Map<string, string>();
  const mediaPattern = /https:\/\/media\.mango\.com\/is\/image\/punto\/(\d{8})-([a-z0-9]{2})-(\d{3})\?([^"' <]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = mediaPattern.exec(html)) !== null) {
    const productId = match[1];
    const colorId = match[2].toUpperCase();
    const variantId = match[3];
    const query = decodeHtml(match[4]).split(/\s/)[0];
    const key = `${productId}:${colorId}`;
    if (images.has(key) && !query.includes('wid=600')) continue;
    images.set(key, `https://media.mango.com/is/image/punto/${productId}-${colorId}-${variantId}?wid=600&hei=840&fit=crop`);
  }
  return images;
}

function mangoCatalogHeaders(portal: PortalConfig, referer: string): Record<string, string> {
  return {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-GB,en;q=0.9',
    Referer: portal.referer ?? referer,
  };
}

function isMangoBlockedHtml(html: string, status: number): boolean {
  const firstChunk = html.slice(0, 2000).toLowerCase();
  return status === 403 || /<title>\s*access denied\s*<\/title>/i.test(html) || firstChunk.includes('errors.edgesuite.net');
}

function titleFromHtml(html: string): string {
  return html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
}

function absoluteHtmlUrl(value: string, baseUrl: string): string | undefined {
  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return undefined;
  }
}

function decodeHtml(value: string): string {
  return value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
}

function productNameFromMangoUrl(productUrl: string): string {
  try {
    const parts = new URL(productUrl).pathname.split('/').filter(Boolean);
    const productIdIndex = parts.findIndex((part) => /^\d{8}$/.test(part));
    const slug = productIdIndex > 0 ? parts[productIdIndex - 1] : parts.at(-1) ?? '';
    return slug.replace(/-/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
  } catch {
    return '';
  }
}

function breadcrumbFromMangoUrl(pageUrl: string): string {
  try {
    return new URL(pageUrl).pathname
      .split('/')
      .filter((part) => part && !/^[a-f0-9]{8}$/i.test(part))
      .slice(2)
      .join(' ');
  } catch {
    return '';
  }
}

async function safeWriteMetadataFiles(week: string, records: MetadataRecord[]): Promise<void> {
  try {
    await writeMetadataFiles(week, records.map(sanitizeMetadataRecord));
  } catch (error) {
    logger.error('Metadata write failed', {
      week,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

async function safeGenerateReports(week: string): Promise<void> {
  try {
    await generateCoverageAudit(week);
    await generateDuplicateDebugReport(week);
    await generateIngestionSummary(week);
  } catch (error) {
    logger.error('Weekly report generation failed', {
      week,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function summaryFromRecords(
  portal: PortalConfig,
  runId: string,
  week: string,
  imagesFound: number,
  blockedPages: number,
  records: MetadataRecord[],
  targetProgress?: ReturnType<typeof createPortalTargetTracker>['progress'],
): PortalRunSummary {
  const failedDownloads = records.filter((record) => record.download_status === 'failed').length;
  const categoryCounts: Record<string, number> = {};
  for (const record of records) {
    if (record.download_status === 'success') {
      const category = sanitizeCategory(record.category);
      categoryCounts[category] = (categoryCounts[category] ?? 0) + 1;
    }
  }
  const targetVal = targetProgress?.target_total ?? 300;
  const validVal = targetProgress?.valid_in_scope_count ?? records.filter(isSuccessfulInScopeRecord).length;
  const completionPercentage = targetVal > 0 ? Math.min(100, Math.round((validVal / targetVal) * 100)) : 0;

  return {
    portal: portal.key,
    week,
    runId,
    total_candidates: imagesFound,
    imagesFound,
    records: records.length,
    downloaded: records.filter((record) => record.download_status === 'success').length,
    skipped_duplicates: records.filter(
      (record) =>
        record.download_status === 'skipped_duplicate' ||
        record.download_status === 'skipped_duplicate_current_run' ||
        record.download_status === 'skipped_previous_week_duplicate',
    ).length,
    failed_downloads: failedDownloads,
    blocked_pages: blockedPages,
    out_of_scope_count: records.filter((record) => record.out_of_scope_for_ai_analysis).length,
    valid_in_scope_count: validVal,
    bucket_counts: targetProgress?.bucket_counts ?? bucketCountsFromRecords(records),
    category_counts: categoryCounts,
    completion_percentage: completionPercentage,
    failures: failedDownloads,
    metadataPath: portalMetadataPath(portal.name, week),
  };
}

function bucketCountsFromRecords(records: MetadataRecord[]): Record<string, number> {
  const counts = emptyBucketCounts();
  for (const record of records.filter(isSuccessfulInScopeRecord)) {
    const bucket = record.target_bucket ?? '';
    const sanitizedBucket = sanitizeCategory(bucket);
    if (sanitizedBucket in counts) counts[sanitizedBucket as keyof typeof counts] += 1;
  }
  return counts;
}

function failedPortalSummary(portal: PortalConfig['key'], runId: string, week: string, error: unknown): PortalRunSummary {
  logger.error('Portal summary recorded as failed', { portal, error: error instanceof Error ? error.message : String(error) });
  return {
    portal,
    week,
    runId,
    total_candidates: 0,
    imagesFound: 0,
    records: 0,
    downloaded: 0,
    skipped_duplicates: 0,
    failed_downloads: 1,
    blocked_pages: isBlockedMessage(error) ? 1 : 0,
    out_of_scope_count: 0,
    valid_in_scope_count: 0,
    bucket_counts: emptyBucketCounts(),
    category_counts: {},
    completion_percentage: 0,
    failures: 1,
    metadataPath: portalMetadataPath(portal, week),
  };
}

function failedPortalRecord(portal: PortalConfig, runId: string, week: string, error: unknown): MetadataRecord {
  return failedPageRecord(portal, portal.baseUrl, runId, week, error, isBlockedMessage(error, portal));
}

function startEntriesFor(portal: PortalConfig, startUrl: string | undefined, portalMax: number): Array<ScrapeTarget & { targetId: string }> {
  const quota = perTargetQuota(portalMax, startUrl ? 1 : Math.max(portal.scrapeTargets.length, 1));
  if (startUrl) {
    return [
      {
        portal: portal.key,
        url: startUrl,
        category: portal.defaultCategory ?? 'unknown',
        maxImages: portalMax,
        targetId: `${portal.key}:custom:0`,
      },
    ];
  }
  const targets: ScrapeTarget[] =
    portal.scrapeTargets.length > 0
      ? portal.scrapeTargets
      : portal.categoryEntryUrls.map((entry) => ({ ...entry }));
  return targets.map((target, index) => ({
    ...target,
    category: sanitizeCategory(target.category),
    portal: target.portal ?? portal.key,
    maxImages: Math.min(target.maxImages ?? quota, quota),
    targetId: `${portal.key}:${sanitizeCategory(target.category)}:${index}`,
  }));
}

function maxImages(portal: PortalConfig, options: RunnerOptions): number {
  return Number(options.maxImagesPerPortal || portal.maxImagesPerPortal);
}

function perTargetQuota(portalMax: number, targetCount: number): number {
  return Math.max(1, Math.ceil(portalMax / Math.max(targetCount, 1)));
}

async function assertNotBlocked(title: string, pageUrl: string, text: string, portal: PortalConfig): Promise<void> {
  const indicators = portal.blockedPageIndicators.length > 0 ? portal.blockedPageIndicators : ['captcha', 'access denied'];
  const haystack = `${title} ${pageUrl} ${text.slice(0, 2000)}`.toLowerCase();
  if (indicators.some((indicator) => haystack.includes(indicator.toLowerCase()))) {
    throw new Error(`Blocked or verification page detected: ${title || pageUrl}`);
  }
}

async function bodyText(page: { locator: (selector: string) => { textContent: (options?: { timeout?: number }) => Promise<string | null> } }): Promise<string> {
  return (await page.locator('body').textContent({ timeout: 5000 }).catch(() => '')) ?? '';
}

function isBadPageText(text: string, portal: PortalConfig): boolean {
  const normalized = text.toLowerCase();
  if (!normalized.trim()) return true;
  if (portal.key === 'mango') {
    return /page doesn'?t exist|we.?re sorry|errors\.edgesuite\.net|<title>\s*access denied\s*<\/title>|^access denied/i.test(normalized);
  }
  return /access denied|verify you are human|captcha|forbidden|unusual traffic/i.test(normalized);
}

function isBlockedError(error: unknown, portal: PortalConfig): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return isBlockedMessage(message, portal);
}

function isBlockedMessage(error: unknown, portal?: PortalConfig): boolean {
  return isBlockedMessageStatus(error, portal) !== 'none';
}

function isBlockedMessageStatus(error: unknown, portal?: PortalConfig): BlockedPageStatus {
  const message = String(error);
  return classifyBlockedPage({
    body_snippet: message,
    portal,
  });
}

function shouldRetryBlockedRequest(status: BlockedPageStatus, retryCount: number): boolean {
  if (status === 'rate_limited') return retryCount < 3;
  if (status === 'cloudflare' || status === 'akamai' || status === 'datadome' || status === 'imperva' || status === 'generic_waf') return retryCount < 2;
  if (status === 'access_denied' || status === 'empty_response') return retryCount < 1;
  return false;
}

function maxScrollsForPortal(portal: PortalConfig): number {
  const envValue = process.env[`CRAWLER_${portal.key.toUpperCase()}_MAX_SCROLLS`];
  return Number(envValue ?? process.env.CRAWLER_MAX_SCROLLS ?? portal.maxScrollRounds ?? 8);
}

function failedPageRecord(
  portal: PortalConfig,
  pageUrl: string,
  runId: string,
  week: string,
  error: unknown,
  blocked: boolean,
  target?: Pick<ScrapeTarget, 'category'>,
  blockedStatus?: BlockedPageStatus,
): MetadataRecord {
  const resolvedCategory = sanitizeCategory(target?.category ?? portal.defaultCategory ?? 'unknown');
  return applyAiEligibility({
    image_id: '',
    scraper_run_id: runId,
    week,
    portal: portal.name,
    category: resolvedCategory,
    position: 'unknown',
    subcategory: 'unknown',
    garment_type: 'unknown',
    product_name: '',
    brand: portal.label,
    source_page_url: pageUrl,
    image_url: '',
    local_file_path: '',
    s3_image_key: '',
    file_name: '',
    file_extension: '',
    file_size_bytes: 0,
    image_width_pixels: 0,
    image_height_pixels: 0,
    resolution_check_pass: false,
    download_status: 'failed',
    http_status: 0,
    is_duplicate: false,
    is_new_image: false,
    already_seen_previous_week: false,
    duplicate_of: '',
    first_seen_week: '',
    retry_count: Number(process.env.CRAWLER_MAX_REQUEST_RETRIES ?? 2),
    blocked_status: blocked ? (blockedStatus ?? blockedStatusFromError(error)) : 'none',
    out_of_scope_for_ai_analysis: false,
    ai_eligible: false,
    ai_ineligibility_reason: '',
    ai_exclusion_reason: '',
    error_message: error instanceof Error ? error.message : String(error),
    date_downloaded: new Date().toISOString().slice(0, 10),
    timestamp_downloaded: new Date().toISOString(),
  });
}

async function cookieHeaderFor(context: { cookies: (urls?: string | string[]) => Promise<Array<{ name: string; value: string }>> }, url: string): Promise<string> {
  const cookies = await context.cookies(url);
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
}

async function existingTargetImageCount(week: string, portal: string, category: Category): Promise<number> {
  try {
    return (await readdir(rawImagesDir(week, portal, sanitizeCategory(category)), { withFileTypes: true })).filter((entry) => entry.isFile()).length;
  } catch {
    return 0;
  }
}

function isoWeek(date: Date): string {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function blockedStatusFromError(error: unknown): MetadataRecord['blocked_status'] {
  return classifyBlockedPage({ body_snippet: String(error) });
}
