import { randomUUID } from 'node:crypto';
import { PlaywrightCrawler } from 'crawlee';
import type { Category, MetadataRecord, PortalConfig, PortalRunSummary, Position, RunnerOptions, ScrapeTarget } from '../types/metadata.js';
import { portalKeys, portals } from '../config/portals.js';
import { downloadImage, resetImageDedupe } from './imageDownloader.js';
import { extractImageCandidates, slowScroll } from '../utils/imageExtractor.js';
import { writeCombinedMetadata, writePortalMetadata } from './metadataWriter.js';
import { ensurePortalOutput, portalMetadataPath } from '../utils/fileManager.js';
import { uniqueByUrl } from '../utils/dedupe.js';
import { logger } from '../utils/logger.js';
import { robotsAllowed } from '../utils/robots.js';
import { applyAiEligibility } from './aiEligibility.js';
import { generateCoverageAudit } from '../reports/coverageAudit.js';
import { generateIngestionSummary } from '../reports/ingestionSummary.js';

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
      await safeWritePortalMetadata(portals[key].name, week, [failureRecord]);
      allRecords.push(failureRecord);
      summaries.push(failure);
    }
  }

  await safeWriteCombinedMetadata(week, allRecords);
  logger.info('Combined metadata written', { week, records: allRecords.length });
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

  await ensurePortalOutput(portal.name, week);
  const records: MetadataRecord[] = [];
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
      maxPoolSize: Number(process.env.CRAWLER_SESSION_POOL_SIZE ?? 4),
      sessionOptions: {
        maxUsageCount: Number(process.env.CRAWLER_SESSION_MAX_USAGE_COUNT ?? 20),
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
    requestHandler: async ({ page, request }) => {
      logger.info('Opening portal page', { portal: portal.key, url: request.url });
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(2500);
      const target = request.userData.target as ScrapeTarget & { targetId: string };
      const pageText = await bodyText(page);
      await assertNotBlocked(await page.title(), page.url(), pageText, portal);
      if (isBadPageText(pageText, portal)) {
        blockedPages += 1;
        records.push(failedPageRecord(portal, request.url, runId, week, new Error('Bad or unavailable page detected'), true, target));
        return;
      }
      await slowScroll(page);
      await page.waitForTimeout(1000);

      const categoryHint = target.category;
      const positionHint = target.position;
      const targetQuota = target.maxImages ?? perTargetQuota(maxImages(portal, options), startEntries.length);
      const targetDone = targetTerminalCounts.get(target.targetId) ?? 0;
      const candidates = uniqueByUrl(await extractImageCandidates(page, portal, target), seenImageUrls).map((candidate) => ({
        ...candidate,
        categoryHint,
        positionHint,
      }));
      imagesFound += candidates.length;
      logger.info('Image candidates extracted', {
        portal: portal.key,
        category: categoryHint,
        position: positionHint,
        count: candidates.length,
        targetQuota,
      });
      if (candidates.length === 0) {
        records.push(failedPageRecord(portal, request.url, runId, week, new Error('No valid product images found for target'), false, target));
        return;
      }

      for (const candidate of candidates) {
        const currentTargetDone = targetTerminalCounts.get(target.targetId) ?? targetDone;
        if (currentTargetDone >= targetQuota) break;
        const cookieHeader = await cookieHeaderFor(page.context(), candidate.imageUrl);
        const record = await downloadImage(portal, candidate, page.context().request, cookieHeader, { runId, week });
        records.push(record);
        if (record.download_status !== 'failed') {
          targetTerminalCounts.set(target.targetId, currentTargetDone + 1);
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
  await safeWritePortalMetadata(portal.name, week, records);

  const summary = summaryFromRecords(portal, runId, week, imagesFound, blockedPages, records);
  logger.info('Portal completed', summary);
  return Object.assign(summary, { summary, records });
}

async function safeWritePortalMetadata(portal: string, week: string, records: MetadataRecord[]): Promise<void> {
  try {
    const metadataPath = await writePortalMetadata(portal, week, records);
    logger.info('Portal metadata written', { portal, week, metadataPath });
  } catch (error) {
    logger.error('Portal metadata write failed; continuing run', {
      portal,
      week,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function safeWriteCombinedMetadata(week: string, records: MetadataRecord[]): Promise<void> {
  try {
    const metadataPath = await writeCombinedMetadata(week, records);
    logger.info('Combined metadata written', { week, metadataPath });
  } catch (error) {
    logger.error('Combined metadata write failed', {
      week,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function safeGenerateReports(week: string): Promise<void> {
  try {
    await generateCoverageAudit(week);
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
): PortalRunSummary {
  const failedDownloads = records.filter((record) => record.download_status === 'failed').length;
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
    failures: failedDownloads,
    metadataPath: portalMetadataPath(portal.name, week),
  };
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
        position: 'unknown',
        maxImages: portalMax,
        targetId: `${portal.key}:custom:0`,
      },
    ];
  }
  const targets: ScrapeTarget[] =
    portal.scrapeTargets.length > 0
      ? portal.scrapeTargets
      : portal.categoryEntryUrls.map((entry) => ({ ...entry, position: 'unknown' as Position }));
  return targets.map((target, index) => ({
    ...target,
    portal: target.portal ?? portal.key,
    maxImages: Math.min(target.maxImages ?? quota, quota),
    targetId: `${portal.key}:${target.category}:${target.position}:${index}`,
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
    return /page doesn'?t exist|we.?re sorry|access denied|unavailable/i.test(normalized);
  }
  return /access denied|verify you are human|captcha|forbidden|unusual traffic/i.test(normalized);
}

function isBlockedError(error: unknown, portal: PortalConfig): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return isBlockedMessage(message, portal);
}

function isBlockedMessage(error: unknown, portal?: PortalConfig): boolean {
  const message = String(error).toLowerCase();
  const indicators = portal?.blockedPageIndicators ?? ['captcha', 'access denied', 'verify you are human', 'blocked'];
  return indicators.some((indicator) => message.includes(indicator.toLowerCase()));
}

function failedPageRecord(
  portal: PortalConfig,
  pageUrl: string,
  runId: string,
  week: string,
  error: unknown,
  blocked: boolean,
  target?: Pick<ScrapeTarget, 'category' | 'position'>,
): MetadataRecord {
  return applyAiEligibility({
    image_id: '',
    scraper_run_id: runId,
    week,
    portal: portal.name,
    category: target?.category ?? portal.defaultCategory ?? 'unknown',
    position: target?.position ?? 'unknown',
    subcategory: 'unknown',
    garment_type: '',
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
    blocked_status: blocked ? blockedStatusFromError(error) : 'none',
    out_of_scope_for_ai_analysis: target?.position === 'accessories',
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

function isoWeek(date: Date): string {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function blockedStatusFromError(error: unknown): MetadataRecord['blocked_status'] {
  const message = String(error).toLowerCase();
  if (message.includes('captcha')) return 'captcha';
  if (message.includes('verification') || message.includes('verify you are human')) return 'verification_page';
  if (message.includes('access denied')) return 'access_denied';
  return 'bot_detected';
}
