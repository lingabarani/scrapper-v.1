import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { portalKeys } from '../config/portals.js';
import { metadataFields, type FashionImageMetadata } from '../config/metadataSchema.js';
import { aiIneligibilityReason } from '../shared/aiEligibility.js';
import { emptyBucketCounts, isDuplicateStatus, isSuccessfulInScopeRecord, targetBuckets, targetTotalDefault } from '../shared/targetTracker.js';
import { sanitizeCategory } from '../shared/categorySanitizer.js';

type PortalStatus = 'failed' | 'partial' | 'pass' | 'blocked' | 'missing_metadata';

interface PortalSummary {
  portal: string;
  total_records: number;
  total_success: number;
  total_failed: number;
  total_blocked: number;
  total_duplicates: number;
  skipped_out_of_scope: number;
  shoes_accessories_skipped: number;
  other_unknown_skipped: number;
  target_progress: string;
  valid_in_scope_count: number;
  target_total: number;
  unknown_category_count: number;
  bucket_counts: Record<string, number>;
  total_ai_eligible: number;
  total_out_of_scope: number;
  total_low_resolution: number;
  success_percentage: number;
  status: PortalStatus;
  ai_exclusion_breakdown: Record<string, number>;
  notes: string[];
  run_ids: string[];
}

interface IngestionSummary {
  run_id: string;
  run_ids: string[];
  week: string;
  total_portals: number;
  total_records: number;
  total_success: number;
  total_failed: number;
  total_blocked: number;
  total_duplicates: number;
  skipped_out_of_scope: number;
  shoes_accessories_skipped: number;
  other_unknown_skipped: number;
  valid_in_scope_count: number;
  unknown_category_count: number;
  total_ai_eligible: number;
  total_out_of_scope: number;
  total_low_resolution: number;
  success_percentage: number;
  failed_portals: string[];
  blocked_portals: string[];
  partial_portals: string[];
  pass_portals: string[];
  missing_metadata_portals: string[];
  ai_exclusion_breakdown: Record<string, number>;
  notes: string[];
  portals: PortalSummary[];
  generated_at: string;
}

export async function generateIngestionSummary(requestedWeek?: string): Promise<IngestionSummary> {
  const week = requestedWeek ?? (await latestMetadataWeek());
  const metadataDir = path.resolve(process.cwd(), 'data', 'metadata', `week=${week}`);
  const reportDir = path.resolve(process.cwd(), 'data', 'reports', `week=${week}`);
  const portalSummaries = await Promise.all(portalKeys.map((portal) => summarizePortal(portal, metadataDir)));
  const summary = buildSummary(week, portalSummaries);

  await mkdir(reportDir, { recursive: true });
  await writeFile(path.join(reportDir, 'ingestion-summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  await writeFile(path.join(reportDir, 'ingestion-summary.md'), renderMarkdown(summary), 'utf8');
  return summary;
}

async function summarizePortal(portal: string, dir: string): Promise<PortalSummary> {
  const metadataFile = await newestPortalMetadataPath(portal, dir);
  const rows = metadataFile ? await readPortalRows(metadataFile) : [];
  const totalSuccess = rows.filter((row) => row.download_status === 'success').length;
  const totalFailed = rows.filter((row) => row.download_status === 'failed').length;
  const totalBlocked = rows.filter(isBlockedRow).length;
  const totalDuplicates = rows.filter(isDuplicateRow).length;
  const skippedOutOfScope = rows.filter(isSkippedOutOfScopeRow).length;
  const shoesAccessoriesSkipped = rows.filter(isShoesAccessoriesSkippedRow).length;
  const otherUnknownSkipped = rows.filter(isOtherUnknownSkippedRow).length;
  const validInScopeCount = rows.filter(isSuccessfulInScopeRecord).length;
  const bucketCounts = bucketCountsFromRows(rows);
  const unknownCategoryCount = rows.filter((row) => sanitizeCategory(row.category) === 'unknown').length;
  const totalAiEligible = rows.filter(isAiEligibleRow).length;
  const totalOutOfScope = rows.filter((row) => booleanValue(row.out_of_scope_for_ai_analysis)).length;
  const totalLowResolution = rows.filter(isLowResolutionRow).length;
  const totalTerminal = totalSuccess + totalDuplicates;
  const successPercentage = rows.length === 0 ? 0 : roundPercent((totalTerminal / rows.length) * 100);
  const status = classifyPortalStatus(rows.length, totalSuccess, totalFailed, totalBlocked, totalDuplicates, totalAiEligible);

  return {
    portal,
    total_records: rows.length,
    total_success: totalSuccess,
    total_failed: totalFailed,
    total_blocked: totalBlocked,
    total_duplicates: totalDuplicates,
    skipped_out_of_scope: skippedOutOfScope,
    shoes_accessories_skipped: shoesAccessoriesSkipped,
    other_unknown_skipped: otherUnknownSkipped,
    target_progress: `${validInScopeCount}/${targetTotalDefault}`,
    valid_in_scope_count: validInScopeCount,
    target_total: targetTotalDefault,
    unknown_category_count: unknownCategoryCount,
    bucket_counts: bucketCounts,
    total_ai_eligible: totalAiEligible,
    total_out_of_scope: totalOutOfScope,
    total_low_resolution: totalLowResolution,
    success_percentage: successPercentage,
    status,
    ai_exclusion_breakdown: rowExclusionBreakdown(rows),
    notes: portalNotes(rows, totalBlocked, totalFailed, totalLowResolution),
    run_ids: [...new Set(rows.map((row) => String(row.scraper_run_id || '')).filter(Boolean))],
  };
}

async function newestPortalMetadataPath(portal: string, metadataDir: string): Promise<string> {
  let entries: string[] = [];
  try {
    entries = await readdir(metadataDir);
  } catch {
    return '';
  }
  const candidates = entries
    .filter((entry) => entry === `${portal}_metadata.xlsx` || new RegExp(`^${portal}_metadata_\\d{8}T\\d{6}\\.xlsx$`).test(entry))
    .map((entry) => path.join(metadataDir, entry));
  const withStats = await Promise.all(
    candidates.map(async (filePath) => ({
      filePath,
      mtimeMs: (await stat(filePath)).mtimeMs,
    })),
  );
  return withStats.sort((a, b) => b.mtimeMs - a.mtimeMs)[0]?.filePath ?? '';
}

function buildSummary(weekValue: string, portals: PortalSummary[]): IngestionSummary {
  const totals = portals.reduce(
    (acc, portal) => ({
      total_records: acc.total_records + portal.total_records,
      total_success: acc.total_success + portal.total_success,
      total_failed: acc.total_failed + portal.total_failed,
      total_blocked: acc.total_blocked + portal.total_blocked,
      total_duplicates: acc.total_duplicates + portal.total_duplicates,
      skipped_out_of_scope: acc.skipped_out_of_scope + portal.skipped_out_of_scope,
      shoes_accessories_skipped: acc.shoes_accessories_skipped + portal.shoes_accessories_skipped,
      other_unknown_skipped: acc.other_unknown_skipped + portal.other_unknown_skipped,
      valid_in_scope_count: acc.valid_in_scope_count + portal.valid_in_scope_count,
      unknown_category_count: acc.unknown_category_count + portal.unknown_category_count,
      total_ai_eligible: acc.total_ai_eligible + portal.total_ai_eligible,
      total_out_of_scope: acc.total_out_of_scope + portal.total_out_of_scope,
      total_low_resolution: acc.total_low_resolution + portal.total_low_resolution,
    }),
    {
      total_records: 0,
      total_success: 0,
      total_failed: 0,
      total_blocked: 0,
      total_duplicates: 0,
      skipped_out_of_scope: 0,
      shoes_accessories_skipped: 0,
      other_unknown_skipped: 0,
      valid_in_scope_count: 0,
      unknown_category_count: 0,
      total_ai_eligible: 0,
      total_out_of_scope: 0,
      total_low_resolution: 0,
    },
  );
  const runIds = [...new Set(portals.flatMap((portal) => portal.run_ids))];
  const nonFailed = totals.total_success + totals.total_duplicates;
  const notes = summaryNotes(portals);
  return {
    run_id: runIds[0] ?? '',
    run_ids: runIds,
    week: weekValue,
    total_portals: portalKeys.length,
    ...totals,
    success_percentage: totals.total_records === 0 ? 0 : roundPercent((nonFailed / totals.total_records) * 100),
    failed_portals: portals.filter((portal) => portal.status === 'failed').map((portal) => portal.portal),
    blocked_portals: portals.filter((portal) => portal.status === 'blocked').map((portal) => portal.portal),
    partial_portals: portals.filter((portal) => portal.status === 'partial').map((portal) => portal.portal),
    pass_portals: portals.filter((portal) => portal.status === 'pass').map((portal) => portal.portal),
    missing_metadata_portals: portals.filter((portal) => portal.status === 'missing_metadata').map((portal) => portal.portal),
    ai_exclusion_breakdown: exclusionBreakdown(portals),
    notes,
    portals,
    generated_at: new Date().toISOString(),
  };
}

async function readPortalRows(filePath: string): Promise<FashionImageMetadata[]> {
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
  const rows: FashionImageMetadata[] = [];

  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const values = Object.fromEntries(
      metadataFields.map((field) => {
        const index = actualHeaders.indexOf(field);
        const value = index >= 0 ? row.getCell(index + 1).value : '';
        return [field, cellValue(value)];
      }),
    ) as unknown as FashionImageMetadata;
    rows.push(values);
  }

  return rows;
}

function classifyPortalStatus(
  rowCount: number,
  successCount: number,
  failedCount: number,
  blockedCount: number,
  duplicateCount: number,
  aiEligibleCount: number,
): PortalStatus {
  if (rowCount === 0) return 'missing_metadata';
  if (blockedCount > 0 && successCount + duplicateCount === 0) return 'blocked';
  if (successCount + duplicateCount === 0) return 'failed';
  if (successCount === 0 && duplicateCount > 0) return 'partial';
  if (failedCount > 0 || blockedCount > 0 || aiEligibleCount === 0) return 'partial';
  return 'pass';
}

function portalNotes(rows: FashionImageMetadata[], blockedPages: number, failures: number, lowResolution: number): string[] {
  const notes: string[] = [];
  const blockedStatuses = [...new Set(rows.map((row) => row.blocked_status).filter((status) => status && status !== 'none'))];
  if (rows.length === 0) notes.push('metadata workbook missing or empty');
  if (blockedPages > 0) notes.push(`blocked pages detected (${blockedStatuses.join(', ') || 'blocked'})`);
  if (failures > 0 && blockedPages === 0) notes.push('failed rows present; inspect error_message values');
  if (lowResolution > 0) notes.push('low or unreadable image resolution rows present');
  return notes;
}

function summaryNotes(portals: PortalSummary[]): string[] {
  const notes: string[] = [];
  if (portals.some((portal) => portal.status === 'missing_metadata')) notes.push('one or more portal metadata workbooks are missing or empty');
  if (portals.some((portal) => portal.total_blocked > 0)) notes.push('blocked-page detection recorded protected pages; no bypass attempted');
  if (portals.some((portal) => portal.total_ai_eligible < portal.total_success)) {
    notes.push('not every successful download is AI-eligible; see ai_exclusion_breakdown and metadata ai_ineligibility_reason');
  }
  return notes;
}

function renderMarkdown(summary: IngestionSummary): string {
  const lines = [
    '# Weekly Ingestion Summary',
    '',
    `Generated: ${summary.generated_at}`,
    `Week: ${summary.week}`,
    `Run ID: ${summary.run_id || 'multiple/unknown'}`,
    `Total portals: ${summary.total_portals}`,
    '',
    '## Totals',
    '',
    `- Total records: ${summary.total_records}`,
    `- Total success: ${summary.total_success}`,
    `- Total failed: ${summary.total_failed}`,
    `- Total blocked: ${summary.total_blocked}`,
    `- Total duplicates: ${summary.total_duplicates}`,
    `- Valid clothing images: ${summary.valid_in_scope_count}`,
    `- Skipped out of scope: ${summary.skipped_out_of_scope}`,
    `- Shoes/accessories skipped: ${summary.shoes_accessories_skipped}`,
    `- Other/unknown skipped: ${summary.other_unknown_skipped}`,
    `- Unknown category rows: ${summary.unknown_category_count}`,
    `- Total AI eligible: ${summary.total_ai_eligible}`,
    `- Total out of scope: ${summary.total_out_of_scope}`,
    `- Total low resolution: ${summary.total_low_resolution}`,
    `- Success percentage: ${summary.success_percentage}%`,
    '',
    '## Portal Summary',
    '',
    '| Portal | Target Progress | Records | Valid Clothing | Failed | Blocked | Duplicates | Skipped OOS | Shoes/Accessories Skipped | Other/Unknown Skipped | Unknown Category | AI Eligible | Out of Scope | Low Resolution | Success % | Status | Buckets |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |',
    ...summary.portals.map(
      (portal) =>
        `| ${portal.portal} | ${portal.target_progress} | ${portal.total_records} | ${portal.valid_in_scope_count} | ${portal.total_failed} | ${portal.total_blocked} | ${portal.total_duplicates} | ${portal.skipped_out_of_scope} | ${portal.shoes_accessories_skipped} | ${portal.other_unknown_skipped} | ${portal.unknown_category_count} | ${portal.total_ai_eligible} | ${portal.total_out_of_scope} | ${portal.total_low_resolution} | ${portal.success_percentage}% | ${portal.status} | ${bucketSummary(portal.bucket_counts)} |`,
    ),
    '',
    '## Classification',
    '',
    `- Failed portals: ${summary.failed_portals.join(', ') || 'none'}`,
    `- Blocked portals: ${summary.blocked_portals.join(', ') || 'none'}`,
    `- Partial portals: ${summary.partial_portals.join(', ') || 'none'}`,
    `- Pass portals: ${summary.pass_portals.join(', ') || 'none'}`,
    `- Missing metadata portals: ${summary.missing_metadata_portals.join(', ') || 'none'}`,
    '',
    '## AI Ineligibility Breakdown',
    '',
    ...Object.entries(summary.ai_exclusion_breakdown).map(([reason, count]) => `- ${reason}: ${count}`),
    '',
    '## Notes',
    '',
    ...summary.notes.map((note) => `- ${note}`),
    ...summary.portals.flatMap((portal) =>
      portal.notes.length === 0 ? [] : portal.notes.map((note) => `- ${portal.portal}: ${note}`),
    ),
    '',
  ];

  return lines.join('\n');
}

function renderConsoleSummary(summary: IngestionSummary): string {
  return [
    `Ingestion summary generated for ${summary.week}`,
    `Markdown: data/reports/week=${summary.week}/ingestion-summary.md`,
    `JSON: data/reports/week=${summary.week}/ingestion-summary.json`,
    '',
    'Portal | Target | Records | Valid Clothing | Failed | Blocked | Skipped OOS | Shoes/Accessories Skipped | Other/Unknown Skipped | AI Eligible | Success % | Status',
    ...summary.portals.map(
      (portal) =>
        `${portal.portal} | ${portal.target_progress} | ${portal.total_records} | ${portal.valid_in_scope_count} | ${portal.total_failed} | ${portal.total_blocked} | ${portal.skipped_out_of_scope} | ${portal.shoes_accessories_skipped} | ${portal.other_unknown_skipped} | ${portal.total_ai_eligible} | ${portal.success_percentage}% | ${portal.status}`,
    ),
  ].join('\n');
}

function isBlockedRow(row: FashionImageMetadata): boolean {
  return row.download_status === 'blocked' || Boolean(row.blocked_status && row.blocked_status !== 'none');
}

function isDuplicateRow(row: FashionImageMetadata): boolean {
  return booleanValue(row.is_duplicate) || isDuplicateStatus(row.download_status);
}

function isSkippedOutOfScopeRow(row: FashionImageMetadata): boolean {
  return row.download_status === 'skipped_out_of_scope' || booleanValue(row.out_of_scope_for_ai_analysis);
}

function isShoesAccessoriesSkippedRow(row: FashionImageMetadata): boolean {
  return isSkippedOutOfScopeRow(row) && /shoe|footwear|sneaker|sandal|boot|bag|jewelry|jewellery|accessory|watch|sunglasses/i.test(row.error_message);
}

function isOtherUnknownSkippedRow(row: FashionImageMetadata): boolean {
  return isSkippedOutOfScopeRow(row) && (sanitizeCategory(row.category) === 'other' || sanitizeCategory(row.category) === 'unknown');
}

function bucketCountsFromRows(rows: FashionImageMetadata[]): Record<string, number> {
  const counts = emptyBucketCounts();
  for (const row of rows.filter(isSuccessfulInScopeRecord)) {
    const bucket = sanitizeCategory(row.target_bucket ?? row.category);
    if ((targetBuckets as readonly string[]).includes(bucket)) counts[bucket as keyof typeof counts] += 1;
  }
  return counts;
}

function bucketSummary(counts: Record<string, number>): string {
  return targetBuckets.map((bucket) => `${bucket}=${counts[bucket] ?? 0}`).join('; ');
}

function isLowResolutionRow(row: FashionImageMetadata): boolean {
  return (
    row.download_status !== 'failed' &&
    (!booleanValue(row.resolution_check_pass) || Number(row.image_width_pixels) < 300 || Number(row.image_height_pixels) < 300)
  );
}

function exclusionBreakdown(portals: PortalSummary[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const portal of portals) {
    for (const [reason, count] of Object.entries(portal.ai_exclusion_breakdown)) {
      counts[reason] = (counts[reason] ?? 0) + count;
    }
  }
  return counts;
}

function rowExclusionBreakdown(rows: FashionImageMetadata[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const reason = computedAiIneligibilityReason(row);
    if (!reason) continue;
    counts[reason] = (counts[reason] ?? 0) + 1;
  }
  return counts;
}

function isAiEligibleRow(row: FashionImageMetadata): boolean {
  return computedAiIneligibilityReason(row) === '';
}

function computedAiIneligibilityReason(row: FashionImageMetadata): string {
  return aiIneligibilityReason(row);
}

function cellValue(value: ExcelJS.CellValue): string | number | boolean {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('text' in value && value.text !== undefined) return String(value.text);
    if ('result' in value && value.result !== undefined) return cellValue(value.result as ExcelJS.CellValue);
    if (value instanceof Date) return value.toISOString();
    return String(value);
  }
  return value;
}

function booleanValue(value: unknown): boolean {
  return value === true || String(value).toLowerCase() === 'true';
}

function roundPercent(value: number): number {
  return Math.round(value * 100) / 100;
}

async function latestMetadataWeek(): Promise<string> {
  const metadataRoot = path.resolve(process.cwd(), 'data', 'metadata');
  try {
    const entries = await readdir(metadataRoot, { withFileTypes: true });
    const weeks = entries
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('week='))
      .map((entry) => entry.name.slice('week='.length))
      .sort()
      .reverse();
    return weeks[0] ?? currentIsoWeek();
  } catch {
    return currentIsoWeek();
  }
}

function parseWeekArg(argv: string[]): string | undefined {
  const arg = argv.find((value) => value.startsWith('--week='));
  return arg?.slice('--week='.length);
}

function currentIsoWeek(): string {
  const now = new Date();
  const utc = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNumber).padStart(2, '0')}`;
}

function isDirectRun(): boolean {
  return Boolean(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url));
}

if (isDirectRun()) {
  generateIngestionSummary(parseWeekArg(process.argv.slice(2)))
    .then((summary) => console.log(renderConsoleSummary(summary)))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
