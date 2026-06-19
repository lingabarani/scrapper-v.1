import 'dotenv/config';
import 'chromedriver';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { Builder, By, until, type WebDriver } from 'selenium-webdriver';
import * as chrome from 'selenium-webdriver/chrome.js';
import { portals, portalKeys } from '../config/portals.js';
import { metadataFields } from '../config/metadataSchema.js';
import type { Category, ImageCandidate, MetadataRecord, ScrapeTarget } from '../types/metadata.js';
import { createSkippedOutOfScopeRecord, downloadImage, resetImageDedupe } from '../shared/imageDownloader.js';
import { writeCombinedMetadata, writePortalMetadata } from '../shared/metadataWriter.js';
import { ensurePortalOutput, portalMetadataPath } from '../utils/fileManager.js';
import { logger } from '../utils/logger.js';
import { canonicalImageUrl, isProductUrl, isUsableImageUrl } from '../utils/urlSafety.js';
import { applyAiEligibility } from '../shared/aiEligibility.js';
import { generateCoverageAudit } from '../reports/coverageAudit.js';
import { generateIngestionSummary } from '../reports/ingestionSummary.js';
import { classifyBlockedPage, isTerminalBlockedStatus, type BlockedPageStatus } from '../shared/blockedPageClassifier.js';
import { saveFailureDiagnostics } from '../shared/failureDiagnostics.js';
import { backoffForBlockedStatus, pacePortalRequest } from '../shared/requestPacing.js';
import { sanitizeCategory, sanitizeMetadataRecord } from '../shared/categorySanitizer.js';
import { isSuccessfulInScopeRecord } from '../shared/targetTracker.js';
import { outOfScopeReasonForCandidate } from '../shared/clothingScopeFilter.js';

const userAgent =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';

const args = parseArgs(process.argv.slice(2));
const portal = portals[args.portal];
const week = isoWeek(new Date());
const runId = randomUUID();
const records: MetadataRecord[] = [];
const seenCandidateUrls = new Set<string>();

await ensurePortalOutput(portal.name, week);
resetImageDedupe();

let driver: WebDriver | undefined;
try {
  driver = await createDriver();
  const targets = targetsForRun();
  for (const target of targets) {
    const quota = target.maxImages ?? perTargetQuota(args.maxImagesPerPortal, targets.length);
    let targetDone = 0;
    const candidates = await extractFromTargetWithRetry(driver, target);
    for (const candidate of candidates) {
      if (targetDone >= quota) break;
      const outOfScopeReason = outOfScopeReasonForCandidate(candidate);
      if (outOfScopeReason) {
        records.push(createSkippedOutOfScopeRecord(portal, candidate, runId, week, outOfScopeReason));
        continue;
      }
      const cookieHeader = await seleniumCookieHeader(driver);
      const record = await downloadImage(portal, candidate, undefined, cookieHeader, { runId, week });
      records.push(record);
      if (isSuccessfulInScopeRecord(record)) targetDone += 1;
    }
  }

  if (records.length === 0) {
    records.push(failedRecord('no product images found', 'bot_detected'));
  }
} catch (error) {
  records.push(failedRecord(error instanceof Error ? error.message : String(error), blockedStatusFromText(String(error))));
  logger.error('Selenium fallback failed', { portal: portal.key, error: error instanceof Error ? error.message : String(error) });
} finally {
  if (driver) await driver.quit();
}

await writePortalMetadata(portal.name, week, records.map(sanitizeMetadataRecord));
await updateCombinedMetadata(week);
await generateCoverageAudit(week);
await generateIngestionSummary(week);

const summary = summarize(records);
logger.info('Selenium fallback completed', {
  portal: portal.key,
  week,
  runId,
  candidates: seenCandidateUrls.size,
  ...summary,
  metadataPath: portalMetadataPath(portal.name, week),
});

async function createDriver(): Promise<WebDriver> {
  const options = new chrome.Options()
    .addArguments('--disable-dev-shm-usage')
    .addArguments('--no-sandbox')
    .addArguments('--window-size=1365,768')
    .addArguments(`--user-agent=${userAgent}`);

  const headless = (process.env.HEADLESS ?? process.env.CRAWLER_HEADLESS ?? 'true').toLowerCase() !== 'false';
  if (headless) options.addArguments('--headless=new');

  return new Builder().forBrowser('chrome').setChromeOptions(options as never).build();
}

async function extractFromTargetWithRetry(driver: WebDriver, target: ScrapeTarget): Promise<ImageCandidate[]> {
  let lastError: Error | undefined;
  for (let attempt = 0; attempt <= 1; attempt += 1) {
    try {
      if (attempt > 0) await backoffForBlockedStatus(blockedStatusFromText(lastError?.message ?? ''), attempt - 1);
      return await extractFromTarget(driver, target, attempt);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      const blockedStatus = blockedStatusFromText(lastError.message);
      logger.warn('Selenium target extraction failed', {
        portal: portal.key,
        url: target.url,
        category: target.category,
        attempt,
        blockedStatus,
        error: lastError.message,
      });
      if (attempt >= 1 || isTerminalBlockedStatus(blockedStatus)) {
        records.push(failedRecord(lastError.message, blockedStatus, target.url, target.category));
        return [];
      }
    }
  }
  return [];
}

async function extractFromTarget(driver: WebDriver, target: ScrapeTarget, retryCount: number): Promise<ImageCandidate[]> {
  logger.info('Opening Selenium target', { portal: portal.key, url: target.url, category: target.category });
  await pacePortalRequest(target.url, {
    portal: portal.key,
    minDelayMs: portal.minDelayMs,
    maxDelayMs: portal.maxDelayMs,
  });
  await driver.get(target.url);
  await driver.wait(until.elementLocated(By.css('body')), 30_000);
  await driver.sleep(2500);
  await slowScroll(driver);
  await waitForSeleniumImageCountToStabilize(driver);

  const blocked = await detectBlockedState(driver);
  if (blocked) {
    await captureSeleniumFailureDiagnostics(driver, blocked.status, blocked.reason, retryCount);
    throw new Error(`${blocked.status}: ${blocked.reason}`);
  }

  const raw = (await driver.executeScript(extractionScript())) as Array<{
    imageUrl: string;
    productUrl?: string;
    altText?: string;
    breadcrumbText?: string;
    productText?: string;
  }>;

  const candidates: ImageCandidate[] = [];
  for (const item of raw) {
    const imageUrl = canonicalImageUrl(item.imageUrl);
    if (!imageUrl || seenCandidateUrls.has(imageUrl)) continue;
    if (!isUsableImageUrl(imageUrl)) continue;
    if (!item.productUrl || !isProductUrl(item.productUrl, portal)) continue;
    if (badCandidateText([item.altText, item.productText, item.imageUrl, item.productUrl].filter(Boolean).join(' '))) continue;
    seenCandidateUrls.add(imageUrl);
    candidates.push({
      imageUrl,
      pageUrl: target.url,
      productUrl: item.productUrl,
      altText: item.altText,
      breadcrumbText: item.breadcrumbText,
      productText: item.productText,
      categoryHint: sanitizeCategory(target.category),
    });
    if (candidates.length >= (target.maxImages ?? args.maxImagesPerPortal)) break;
  }

  if (candidates.length === 0) {
    records.push(failedRecord('no product images found', 'bot_detected', target.url, target.category));
  }

  logger.info('Selenium candidates extracted', { portal: portal.key, url: target.url, category: target.category, candidates: candidates.length });
  return candidates;
}

async function slowScroll(driver: WebDriver): Promise<void> {
  const maxScrolls = Math.max(1, Number(process.env.SELENIUM_MAX_SCROLLS ?? process.env.CRAWLER_MAX_SCROLLS ?? portal.maxScrollRounds ?? 8));
  for (let index = 0; index < maxScrolls; index += 1) {
    await driver.executeScript('window.scrollBy(0, Math.floor(window.innerHeight * 0.85));');
    await driver.sleep(900);
  }
  await driver.executeScript('window.scrollTo(0, 0);');
  await driver.sleep(500);
  await driver.executeScript('window.scrollTo(0, document.body.scrollHeight);');
  await driver.sleep(1500);
}

async function waitForSeleniumImageCountToStabilize(driver: WebDriver): Promise<number> {
  const stableChecks = Math.max(1, portal.imageStabilizationRounds ?? 3);
  const maxChecks = Math.max(stableChecks + 1, Number(process.env.SELENIUM_IMAGE_STABILIZATION_CHECKS ?? 8));
  let previousCount = -1;
  let stableCount = 0;
  let latestCount = 0;

  for (let index = 0; index < maxChecks; index += 1) {
    latestCount = Number(await driver.executeScript('return document.images ? document.images.length : 0;'));
    if (latestCount === previousCount) stableCount += 1;
    else stableCount = 0;
    if (stableCount >= stableChecks) return latestCount;
    previousCount = latestCount;
    await driver.sleep(700);
  }

  return latestCount;
}

async function detectBlockedState(driver: WebDriver): Promise<{ status: MetadataRecord['blocked_status']; reason: string } | undefined> {
  const title = await driver.getTitle().catch(() => '');
  const bodyText = await driver.findElement(By.css('body')).getText().catch(() => '');
  const currentUrl = await driver.getCurrentUrl().catch(() => '');

  const status = classifyBlockedPage({
    page_title: title,
    final_url: currentUrl,
    body_snippet: bodyText.slice(0, 2000),
    portal,
  });
  if (status !== 'none') return { status, reason: `${status} detected` };
  return undefined;
}

async function captureSeleniumFailureDiagnostics(driver: WebDriver, blockedStatus: BlockedPageStatus, reason: string, retryCount: number): Promise<void> {
  try {
    const pageTitle = await driver.getTitle().catch(() => '');
    const finalUrl = await driver.getCurrentUrl().catch(() => portal.baseUrl);
    const bodySnippet = (await driver.findElement(By.css('body')).getText().catch(() => '')).slice(0, 2000);
    const html = await driver.getPageSource().catch(() => undefined);
    const screenshotBase64 = await driver.takeScreenshot().catch(() => undefined);
    await saveFailureDiagnostics({
      week,
      portal: portal.name,
      blockedStatus,
      finalUrl,
      pageTitle,
      bodySnippet,
      html,
      screenshot: screenshotBase64 ? Buffer.from(screenshotBase64, 'base64') : undefined,
      reason,
      retryCount,
    });
  } catch (error) {
    logger.warn('Selenium failure diagnostics capture failed', {
      portal: portal.key,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function extractionScript(): string {
  return `
    const valuesFromSrcset = (srcset) => {
      if (!srcset) return [];
      return srcset.split(',').map((entry) => entry.trim().split(/\\s+/)[0]).filter(Boolean);
    };
    const absolute = (value) => {
      try { return new URL(value, location.href).toString(); } catch { return ''; }
    };
    const candidates = [];
    const push = (imageUrl, productUrl, altText, productText) => {
      const normalized = absolute(imageUrl);
      if (!normalized || normalized.startsWith('data:') || normalized.startsWith('blob:')) return;
      if (/null|transparent-background|\\.svg|onetrust|cookie|consent|logo/i.test(normalized)) return;
      if (!productUrl || !(/-p-?\\d+\\.html/i.test(productUrl) || /\\/product\\//i.test(productUrl))) return;
      candidates.push({
        imageUrl: normalized,
        productUrl: productUrl ? absolute(productUrl) : undefined,
        altText: altText || '',
        productText: productText || document.title || '',
        breadcrumbText: Array.from(document.querySelectorAll('[aria-label*="breadcrumb" i], nav, [class*="breadcrumb" i]'))
          .map((element) => element.textContent?.trim() || '')
          .filter(Boolean)
          .join(' ')
      });
    };
    for (const image of Array.from(document.querySelectorAll('img'))) {
      const anchor = image.closest('a');
      const productText = anchor?.textContent?.trim() || image.alt || document.querySelector('h1')?.textContent?.trim() || document.title;
      push(image.currentSrc, anchor?.href, image.alt, productText);
      push(image.src, anchor?.href, image.alt, productText);
      for (const attr of ['data-src', 'data-original', 'data-image', 'data-lazy-src']) {
        push(image.getAttribute(attr), anchor?.href, image.alt, productText);
      }
      for (const srcsetUrl of valuesFromSrcset(image.getAttribute('srcset') || image.getAttribute('data-srcset'))) {
        push(srcsetUrl, anchor?.href, image.alt, productText);
      }
    }
    for (const source of Array.from(document.querySelectorAll('picture source'))) {
      const picture = source.closest('picture');
      const image = picture?.querySelector('img');
      const anchor = source.closest('a') || image?.closest('a');
      const productText = anchor?.textContent?.trim() || image?.alt || document.title;
      for (const srcsetUrl of valuesFromSrcset(source.getAttribute('srcset') || source.getAttribute('data-srcset'))) {
        push(srcsetUrl, anchor?.href, image?.alt, productText);
      }
    }
    return candidates;
  `;
}

function failedRecord(
  errorMessage: string,
  blockedStatus: MetadataRecord['blocked_status'],
  pageUrl = portal.baseUrl,
  category: Category = 'unknown',
): MetadataRecord {
  const now = new Date();
  const sanitizedCategory = sanitizeCategory(category);
  return applyAiEligibility({
    image_id: '',
    scraper_run_id: runId,
    week,
    portal: portal.name,
    category: sanitizedCategory,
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
    retry_count: 0,
    blocked_status: blockedStatus,
    out_of_scope_for_ai_analysis: false,
    ai_eligible: false,
    ai_ineligibility_reason: '',
    ai_exclusion_reason: '',
    error_message: errorMessage,
    date_downloaded: now.toISOString().slice(0, 10),
    timestamp_downloaded: now.toISOString(),
  });
}

function targetsForRun(): ScrapeTarget[] {
  const quota = perTargetQuota(args.maxImagesPerPortal, portal.scrapeTargets.length);
  return portal.scrapeTargets.map((target) => ({
    ...target,
    category: sanitizeCategory(target.category),
    maxImages: Math.min(target.maxImages ?? quota, quota),
  }));
}

function perTargetQuota(portalMax: number, targetCount: number): number {
  return Math.max(1, Math.ceil(portalMax / Math.max(targetCount, 1)));
}

function badCandidateText(text: string): boolean {
  return /null|transparent-background|\.svg|onetrust|cookie|consent|logo|homepage|hero/i.test(text.toLowerCase());
}

async function seleniumCookieHeader(driver: WebDriver): Promise<string> {
  const cookies = await driver.manage().getCookies();
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
}

async function updateCombinedMetadata(weekValue: string): Promise<void> {
  const allRecords: MetadataRecord[] = [];
  for (const key of portalKeys) {
    allRecords.push(...(await readMetadataWorkbook(portalMetadataPath(key, weekValue))).map(sanitizeMetadataRecord));
  }
  await writeCombinedMetadata(weekValue, allRecords);
}

async function readMetadataWorkbook(filePath: string): Promise<MetadataRecord[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.readFile(filePath);
  } catch {
    return [];
  }
  const sheet = workbook.getWorksheet('metadata');
  if (!sheet) return [];
  const headers = sheet.getRow(1).values;
  const actualHeaders = Array.isArray(headers) ? headers.slice(1).map(String) : [];
  const rows: MetadataRecord[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const record = Object.fromEntries(
      actualHeaders.map((header, index) => [header, row.getCell(index + 1).value ?? '']),
    ) as unknown as MetadataRecord;
    rows.push(record);
  }
  return rows;
}

function summarize(items: MetadataRecord[]): {
  successfulDownloads: number;
  skippedDuplicates: number;
  failedDownloads: number;
} {
  return {
    successfulDownloads: items.filter((record) => record.download_status === 'success').length,
    skippedDuplicates: items.filter((record) => record.download_status.includes('skipped')).length,
    failedDownloads: items.filter((record) => record.download_status === 'failed').length,
  };
}

function blockedStatusFromText(value: string): BlockedPageStatus {
  return classifyBlockedPage({ body_snippet: value, portal });
}

function parseArgs(argv: string[]): { maxImagesPerPortal: number; portal: 'zara' | 'shein' } {
  const values = Object.fromEntries(
    argv
      .filter((arg) => arg.startsWith('--'))
      .map((arg) => {
        const [key, ...rest] = arg.slice(2).split('=');
        return [key, rest.join('=') || 'true'];
      }),
  );
  const selectedPortal = String(values.portal ?? process.env.SELENIUM_PORTAL ?? 'zara').toLowerCase();
  if (selectedPortal !== 'zara' && selectedPortal !== 'shein') {
    throw new Error('Selenium fallback is restricted to --portal=zara or --portal=shein');
  }
  return {
    portal: selectedPortal,
    maxImagesPerPortal: Number(values.maxImagesPerPortal ?? process.env.MAX_IMAGES_PER_PORTAL ?? 50),
  };
}

function isoWeek(date: Date): string {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNumber).padStart(2, '0')}`;
}
