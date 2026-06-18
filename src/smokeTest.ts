import 'dotenv/config';
import { access, readFile, writeFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { portalKeys, portals } from './config/portals.js';
import { runPortal } from './utils/portalRunner.js';
import type { PortalKey, PortalRunSummary } from './types/metadata.js';
import { logger } from './utils/logger.js';
import { metadataFields } from './config/metadataSchema.js';

interface SmokeResult {
  portal: PortalKey;
  imagesFound: number;
  imagesDownloaded: number;
  metadataRows: number;
  failures: number;
  status: 'PASS' | 'PARTIAL' | 'FAIL';
  errorMessage: string;
}

const maxImagesPerPortal = Number(process.env.SMOKE_MAX_IMAGES_PER_PORTAL ?? 50);
const selectedPortals = parseSelectedPortals(process.argv.slice(2));
const results = await readPreviousResults();

process.env.CRAWLER_REQUEST_TIMEOUT_SECS ??= '600';

for (const key of selectedPortals) {
  try {
    logger.info('Starting smoke test portal', { portal: key, maxImagesPerPortal });
    const summary = await runPortal(portals[key], {
      portal: key,
      maxImagesPerPortal,
    });
    upsertResult(results, await validatePortal(summary));
  } catch (error) {
    upsertResult(results, {
      portal: key,
      imagesFound: 0,
      imagesDownloaded: 0,
      metadataRows: 0,
      failures: 1,
      status: 'FAIL',
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    logger.error('Smoke test portal failed', { portal: key, error: error instanceof Error ? error.message : String(error) });
  }
  await persistResults(results);
  await writeSmokeReport(results);
}

await writeSmokeReport(results);
logger.info('Smoke test report written', { path: 'docs/smoke-test-report.md' });

async function validatePortal(summary: PortalRunSummary): Promise<SmokeResult> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(summary.metadataPath);
  const sheet = workbook.getWorksheet('metadata');
  if (!sheet) {
    return resultFromSummary(summary, 0, 'FAIL', 'metadata worksheet is missing');
  }

  const header = sheet.getRow(1).values;
  const requiredHeaders = [...metadataFields];
  const actualHeaders = Array.isArray(header) ? header.slice(1).map(String) : [];
  const headersValid = requiredHeaders.every((value, index) => actualHeaders[index] === value);
  const metadataRows = Math.max(0, sheet.rowCount - 1);
  const imageUrlColumn = requiredHeaders.indexOf('image_url') + 1;
  const localPathColumn = requiredHeaders.indexOf('local_file_path') + 1;
  const statusColumn = requiredHeaders.indexOf('download_status') + 1;
  const blankImageUrls: number[] = [];
  const missingFiles: string[] = [];

  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const imageUrl = String(row.getCell(imageUrlColumn).value ?? '').trim();
    const localPath = String(row.getCell(localPathColumn).value ?? '').trim();
    const status = String(row.getCell(statusColumn).value ?? '').trim();
    if (!imageUrl && status !== 'failed') blankImageUrls.push(rowNumber);
    if (localPath && status === 'success') {
      try {
        await access(localPath);
      } catch {
        missingFiles.push(localPath);
      }
    }
  }

  const errors = [
    headersValid ? '' : 'metadata headers do not match required smoke-test columns',
    metadataRows === summary.records ? '' : `metadata rows (${metadataRows}) do not match attempted image records (${summary.records})`,
    blankImageUrls.length === 0 ? '' : `blank image_url values at rows ${blankImageUrls.join(', ')}`,
    missingFiles.length === 0 ? '' : `${missingFiles.length} local files referenced by metadata are missing`,
    summary.downloaded <= maxImagesPerPortal ? '' : `downloaded more than ${maxImagesPerPortal} images`,
    summary.downloaded > 0 ? '' : 'no images downloaded',
  ].filter(Boolean);

  if (errors.length > 0) {
    return resultFromSummary(summary, metadataRows, 'FAIL', errors.join('; '));
  }

  return resultFromSummary(summary, metadataRows, summary.failures > 0 ? 'PARTIAL' : 'PASS', '');
}

function resultFromSummary(
  summary: PortalRunSummary,
  metadataRows: number,
  status: SmokeResult['status'],
  errorMessage: string,
): SmokeResult {
  return {
    portal: summary.portal,
    imagesFound: summary.imagesFound,
    imagesDownloaded: summary.downloaded,
    metadataRows,
    failures: summary.failures,
    status,
    errorMessage,
  };
}

async function writeSmokeReport(rows: SmokeResult[]): Promise<void> {
  const ordered = portalKeys
    .map((key) => rows.find((row) => row.portal === key))
    .filter((row): row is SmokeResult => Boolean(row));
  const lines = [
    '# Smoke Test Report',
    '',
    `Generated: ${new Date().toISOString()}`,
    '',
    '| Portal | Images Found | Images Downloaded | Metadata Rows | Failures | Status |',
    '| ------ | ------------ | ----------------- | ------------- | -------- | ------ |',
    ...ordered.map(
      (row) =>
        `| ${row.portal} | ${row.imagesFound} | ${row.imagesDownloaded} | ${row.metadataRows} | ${row.failures} | ${row.status}${row.errorMessage ? ` - ${escapePipes(row.errorMessage)}` : ''} |`,
    ),
    '',
  ];

  await writeFile('docs/smoke-test-report.md', lines.join('\n'), 'utf8');
}

function escapePipes(value: string): string {
  return value.replace(/\|/g, '\\|');
}

function parseSelectedPortals(argv: string[]): PortalKey[] {
  const portalArg = argv.find((arg) => arg.startsWith('--portal='));
  if (!portalArg) return portalKeys;
  const value = portalArg.slice('--portal='.length);
  if (value === 'all') return portalKeys;
  const selected = value.split(',').map((item) => item.trim()).filter(Boolean);
  for (const key of selected) {
    if (!portalKeys.includes(key as PortalKey)) {
      throw new Error(`Invalid smoke portal "${key}". Use all or: ${portalKeys.join(', ')}`);
    }
  }
  return selected as PortalKey[];
}

function upsertResult(results: SmokeResult[], result: SmokeResult): void {
  const index = results.findIndex((item) => item.portal === result.portal);
  if (index >= 0) results[index] = result;
  else results.push(result);
}

async function readPreviousResults(): Promise<SmokeResult[]> {
  try {
    return JSON.parse(await readFile('docs/smoke-test-results.json', 'utf8')) as SmokeResult[];
  } catch {
    return [];
  }
}

async function persistResults(results: SmokeResult[]): Promise<void> {
  await writeFile('docs/smoke-test-results.json', `${JSON.stringify(results, null, 2)}\n`, 'utf8');
}
