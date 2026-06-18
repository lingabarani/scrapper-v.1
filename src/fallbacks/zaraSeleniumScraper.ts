import 'dotenv/config';
import 'chromedriver';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { Builder, By, until, type WebDriver } from 'selenium-webdriver';
import * as chrome from 'selenium-webdriver/chrome.js';
import { portals, portalKeys } from '../config/portals.js';
import { metadataFields } from '../config/metadataSchema.js';
import type { Category, ImageCandidate, MetadataRecord, ScrapeTarget } from '../types/metadata.js';
import { downloadImage, resetImageDedupe } from '../shared/imageDownloader.js';
import { writeCombinedMetadata, writePortalMetadata } from '../shared/metadataWriter.js';
import { ensurePortalOutput, portalMetadataPath } from '../utils/fileManager.js';
import { logger } from '../utils/logger.js';
import { canonicalImageUrl, isProductUrl, isUsableImageUrl } from '../utils/urlSafety.js';
import { applyAiEligibility } from '../shared/aiEligibility.js';
import { generateCoverageAudit } from '../reports/coverageAudit.js';
import { generateIngestionSummary } from '../reports/ingestionSummary.js';

const userAgent =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';

const portal = portals.zara;
const args = parseArgs(process.argv.slice(2));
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
    const candidates = await extractFromTarget(driver, target);
    for (const candidate of candidates) {
      if (targetDone >= quota) break;
      const cookieHeader = await seleniumCookieHeader(driver);
      const record = await downloadImage(portal, candidate, undefined, cookieHeader, { runId, week });
      records.push(record);
      if (record.download_status !== 'failed') targetDone += 1;
    }
  }

  if (records.length === 0) {
    records.push(failedRecord('no product images found', 'bot_detected'));
  }
} catch (error) {
  records.push(failedRecord(error instanceof Error ? error.message : String(error), blockedStatusFromText(String(error))));
  logger.error('Zara Selenium fallback failed', { error: error instanceof Error ? error.message : String(error) });
} finally {
  if (driver) await driver.quit();
}

await writePortalMetadata(portal.name, week, records);
await updateCombinedMetadata(week);
await generateCoverageAudit(week);
await generateIngestionSummary(week);

const summary = summarize(records);
logger.info('Zara Selenium fallback completed', {
  week,
  runId,
  candidates: seenCandidateUrls.size,
  ...summary,
  metadataPath: portalMetadataPath(portal.name, week),
});

async function createDriver(): Promise<WebDriver> {
  const options = new chrome.Options()
    .addArguments('--disable-blink-features=AutomationControlled')
    .addArguments('--disable-dev-shm-usage')
    .addArguments('--no-sandbox')
    .addArguments('--window-size=1365,768')
    .addArguments(`--user-agent=${userAgent}`);

  const headless = (process.env.HEADLESS ?? process.env.CRAWLER_HEADLESS ?? 'true').toLowerCase() !== 'false';
  if (headless) options.addArguments('--headless=new');

  return new Builder().forBrowser('chrome').setChromeOptions(options as never).build();
}

async function extractFromTarget(driver: WebDriver, target: ScrapeTarget): Promise<ImageCandidate[]> {
  logger.info('Opening Zara Selenium target', { url: target.url, category: target.category, position: target.position });
  await driver.get(target.url);
  await driver.wait(until.elementLocated(By.css('body')), 30_000);
  await driver.sleep(2500);
  await slowScroll(driver);

  const blocked = await detectBlockedState(driver);
  if (blocked) {
    records.push(failedRecord(blocked.reason, blocked.status, target.url, target.category, target.position));
    return [];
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
      categoryHint: target.category,
      positionHint: target.position,
    });
    if (candidates.length >= (target.maxImages ?? args.maxImagesPerPortal)) break;
  }

  if (candidates.length === 0) {
    records.push(failedRecord('no product images found', 'bot_detected', target.url, target.category, target.position));
  }

  logger.info('Zara Selenium candidates extracted', { url: target.url, category: target.category, position: target.position, candidates: candidates.length });
  return candidates;
}

async function slowScroll(driver: WebDriver): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await driver.executeScript('window.scrollBy(0, Math.floor(window.innerHeight * 0.85));');
    await driver.sleep(900);
  }
  await driver.executeScript('window.scrollTo(0, 0);');
  await driver.sleep(500);
  await driver.executeScript('window.scrollTo(0, document.body.scrollHeight);');
  await driver.sleep(1500);
}

async function detectBlockedState(driver: WebDriver): Promise<{ status: MetadataRecord['blocked_status']; reason: string } | undefined> {
  const title = await driver.getTitle().catch(() => '');
  const bodyText = await driver.findElement(By.css('body')).getText().catch(() => '');
  const currentUrl = await driver.getCurrentUrl().catch(() => '');
  const text = `${title} ${bodyText} ${currentUrl}`.toLowerCase();

  if (text.includes('captcha')) return { status: 'captcha', reason: 'captcha detected' };
  if (text.includes('verify you are human') || text.includes('verification')) {
    return { status: 'verification_page', reason: 'verification page detected' };
  }
  if (text.includes('access denied') || text.includes('forbidden') || text.includes('403')) {
    return { status: 'access_denied', reason: 'access denied or forbidden response detected' };
  }
  if (text.includes('bot') || text.includes('unusual traffic')) {
    return { status: 'bot_detected', reason: 'bot detection or unusual traffic page detected' };
  }
  if (!bodyText.trim() && !title.trim()) return { status: 'bot_detected', reason: 'blank or empty response' };
  return undefined;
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
      if (!productUrl || !/-p\\d+\\.html/i.test(productUrl)) return;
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
  position: MetadataRecord['position'] = 'unknown',
): MetadataRecord {
  const now = new Date();
  return applyAiEligibility({
    image_id: '',
    scraper_run_id: runId,
    week,
    portal: portal.name,
    category,
    position,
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
    retry_count: 0,
    blocked_status: blockedStatus,
    out_of_scope_for_ai_analysis: position === 'accessories',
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
    allRecords.push(...(await readMetadataWorkbook(portalMetadataPath(key, weekValue))));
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

function blockedStatusFromText(value: string): MetadataRecord['blocked_status'] {
  const text = value.toLowerCase();
  if (text.includes('captcha')) return 'captcha';
  if (text.includes('verify') || text.includes('verification')) return 'verification_page';
  if (text.includes('access denied') || text.includes('forbidden') || text.includes('403')) return 'access_denied';
  if (text.includes('bot') || text.includes('unusual traffic') || text.includes('blank') || text.includes('empty')) return 'bot_detected';
  return 'none';
}

function parseArgs(argv: string[]): { maxImagesPerPortal: number } {
  const values = Object.fromEntries(
    argv
      .filter((arg) => arg.startsWith('--'))
      .map((arg) => {
        const [key, ...rest] = arg.slice(2).split('=');
        return [key, rest.join('=') || 'true'];
      }),
  );
  return {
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
