import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { portalKeys, portals } from '../config/portals.js';
import { metadataFields, type FashionImageMetadata } from '../config/metadataSchema.js';
import { aiIneligibilityReason } from '../shared/aiEligibility.js';
import { emptyBucketCounts, isDuplicateStatus, isSuccessfulInScopeRecord, targetBuckets } from '../shared/targetTracker.js';

type PortalStatus = 'PASS' | 'PARTIAL' | 'BLOCKED' | 'LIMITED' | 'FAIL' | 'MISSING_METADATA';
type TargetKey =
  | 'women_upper'
  | 'women_lower'
  | 'women_footwear'
  | 'men_upper'
  | 'men_lower'
  | 'men_footwear'
  | 'kids_upper'
  | 'kids_lower'
  | 'kids_footwear'
  | 'accessories_out_of_scope';

interface TargetCoverage {
  success_count: number;
  failed_count: number;
  blocked_count: number;
  duplicate_count: number;
  status: PortalStatus;
  notes: string[];
}

interface PortalCoverage {
  portal: string;
  status: PortalStatus;
  total_records: number;
  success_count: number;
  failed_count: number;
  blocked_count: number;
  duplicate_count: number;
  target_progress: string;
  valid_in_scope_count: number;
  accessories_ignored_count: number;
  unknown_ignored_count: number;
  bucket_counts: Record<string, number>;
  ai_eligible_count: number;
  out_of_scope_count: number;
  low_resolution_count: number;
  metadata_file: string;
  targets: Record<TargetKey, TargetCoverage>;
  notes: string[];
}

interface CoverageAudit {
  week: string;
  generated_at: string;
  portals: PortalCoverage[];
  totals: Omit<PortalCoverage, 'portal' | 'status' | 'metadata_file' | 'targets' | 'notes'>;
}

const targetSpecs: Array<{ key: TargetKey; category?: FashionImageMetadata['category']; position: FashionImageMetadata['position'] }> = [
  { key: 'women_upper', category: 'women', position: 'upper_garment' },
  { key: 'women_lower', category: 'women', position: 'lower_garment' },
  { key: 'women_footwear', category: 'women', position: 'footwear' },
  { key: 'men_upper', category: 'men', position: 'upper_garment' },
  { key: 'men_lower', category: 'men', position: 'lower_garment' },
  { key: 'men_footwear', category: 'men', position: 'footwear' },
  { key: 'kids_upper', category: 'kids', position: 'upper_garment' },
  { key: 'kids_lower', category: 'kids', position: 'lower_garment' },
  { key: 'kids_footwear', category: 'kids', position: 'footwear' },
  { key: 'accessories_out_of_scope', position: 'accessories' },
];

export async function generateCoverageAudit(requestedWeek?: string): Promise<CoverageAudit> {
  const week = requestedWeek ?? (await latestMetadataWeek());
  const metadataDir = path.resolve(process.cwd(), 'data', 'metadata', `week=${week}`);
  const reportDir = path.resolve(process.cwd(), 'data', 'reports', `week=${week}`);
  const portalsCoverage = await Promise.all(portalKeys.map((portal) => summarizePortal(portal, week, metadataDir)));
  const audit: CoverageAudit = {
    week,
    generated_at: new Date().toISOString(),
    portals: portalsCoverage,
    totals: totalCoverage(portalsCoverage),
  };

  await mkdir(reportDir, { recursive: true });
  await writeFile(path.join(reportDir, 'coverage-audit.json'), `${JSON.stringify(audit, null, 2)}\n`, 'utf8');
  await writeFile(path.join(reportDir, 'coverage-audit.md'), renderMarkdown(audit), 'utf8');
  return audit;
}

async function summarizePortal(portal: string, week: string, metadataDir: string): Promise<PortalCoverage> {
  const metadataFile = await newestPortalMetadataPath(portal, metadataDir);
  const rows = metadataFile ? await readPortalRows(metadataFile) : [];
  const targets = Object.fromEntries(targetSpecs.map((target) => [target.key, summarizeTarget(portal, rows, target, Boolean(metadataFile))])) as Record<
    TargetKey,
    TargetCoverage
  >;
  const successCount = rows.filter((row) => row.download_status === 'success').length;
  const failedCount = rows.filter((row) => row.download_status === 'failed').length;
  const blockedCount = rows.filter(isBlockedRow).length;
  const duplicateCount = rows.filter(isDuplicateRow).length;
  const validInScopeCount = rows.filter(isSuccessfulInScopeRecord).length;
  const aiEligibleCount = rows.filter(isAiEligibleRow).length;
  const outOfScopeCount = rows.filter((row) => booleanValue(row.out_of_scope_for_ai_analysis)).length;
  const lowResolutionCount = rows.filter(isLowResolutionRow).length;
  const notes = portalNotes(portal, rows, targets, metadataFile, week);
  return {
    portal,
    status: classifyPortalStatus(Boolean(metadataFile), rows, targets),
    total_records: rows.length,
    success_count: successCount,
    failed_count: failedCount,
    blocked_count: blockedCount,
    duplicate_count: duplicateCount,
    target_progress: `${validInScopeCount}/100`,
    valid_in_scope_count: validInScopeCount,
    accessories_ignored_count: rows.filter((row) => row.target_bucket === 'accessories_out_of_scope').length,
    unknown_ignored_count: rows.filter((row) => row.target_bucket === 'unknown_out_of_scope').length,
    bucket_counts: bucketCountsFromRows(rows),
    ai_eligible_count: aiEligibleCount,
    out_of_scope_count: outOfScopeCount,
    low_resolution_count: lowResolutionCount,
    metadata_file: metadataFile ? path.relative(process.cwd(), metadataFile) : '',
    targets,
    notes,
  };
}

function summarizeTarget(
  portal: string,
  rows: FashionImageMetadata[],
  target: (typeof targetSpecs)[number],
  hasMetadata: boolean,
): TargetCoverage {
  if (!hasMetadata) {
    return { success_count: 0, failed_count: 0, blocked_count: 0, duplicate_count: 0, status: 'MISSING_METADATA', notes: ['metadata workbook missing'] };
  }
  const targetRows = rows.filter((row) =>
    target.category ? row.category === target.category && row.position === target.position : row.position === target.position,
  );
  const successCount = targetRows.filter((row) => row.download_status === 'success').length;
  const failedCount = targetRows.filter((row) => row.download_status === 'failed').length;
  const blockedCount = targetRows.filter(isBlockedRow).length;
  const duplicateCount = targetRows.filter(isDuplicateRow).length;
  const notes = targetNotes(portal, target, targetRows);
  return {
    success_count: successCount,
    failed_count: failedCount,
    blocked_count: blockedCount,
    duplicate_count: duplicateCount,
    status: classifyTargetStatus(targetRows.length, successCount, failedCount, blockedCount, duplicateCount, isConfiguredTarget(portal, target)),
    notes,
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

function classifyPortalStatus(hasMetadata: boolean, rows: FashionImageMetadata[], targets: Record<TargetKey, TargetCoverage>): PortalStatus {
  if (!hasMetadata) return 'MISSING_METADATA';
  if (rows.length === 0) return 'FAIL';
  const successCount = rows.filter((row) => row.download_status === 'success').length;
  const duplicateCount = rows.filter(isDuplicateRow).length;
  const blockedCount = rows.filter(isBlockedRow).length;
  if (blockedCount > 0 && successCount + duplicateCount === 0) return 'BLOCKED';
  if (successCount + duplicateCount === 0) return 'FAIL';
  const inScopeTargets = targetSpecs.filter((target) => target.key !== 'accessories_out_of_scope').map((target) => targets[target.key]);
  if (inScopeTargets.every((target) => target.status === 'LIMITED')) return 'LIMITED';
  if (
    rows.some((row) => row.download_status === 'failed') ||
    blockedCount > 0 ||
    inScopeTargets.some((target) => target.status !== 'PASS')
  ) {
    return 'PARTIAL';
  }
  return 'PASS';
}

function classifyTargetStatus(
  rowCount: number,
  successCount: number,
  failedCount: number,
  blockedCount: number,
  duplicateCount: number,
  configured: boolean,
): PortalStatus {
  if (!configured) return 'LIMITED';
  if (blockedCount > 0 && successCount + duplicateCount === 0) return 'BLOCKED';
  if (successCount > 0) return failedCount > 0 || blockedCount > 0 ? 'PARTIAL' : 'PASS';
  if (duplicateCount > 0) return 'PARTIAL';
  if (failedCount > 0 || rowCount > 0) return 'FAIL';
  return 'PARTIAL';
}

function portalNotes(
  portal: string,
  rows: FashionImageMetadata[],
  targets: Record<TargetKey, TargetCoverage>,
  metadataFile: string,
  week: string,
): string[] {
  const notes: string[] = [];
  if (!metadataFile) notes.push(`missing metadata workbook for week=${week}`);
  const blockedStatuses = [...new Set(rows.map((row) => row.blocked_status).filter((status) => status && status !== 'none'))];
  if (blockedStatuses.length > 0) notes.push(`blocked statuses observed: ${blockedStatuses.join(', ')}`);
  const missingConfigured = targetSpecs
    .filter((target) => target.key !== 'accessories_out_of_scope' && isConfiguredTarget(portal, target) && targets[target.key].success_count === 0)
    .map((target) => target.key);
  if (missingConfigured.length > 0) notes.push(`configured targets without successful downloads: ${missingConfigured.join(', ')}`);
  const unconfigured = targetSpecs
    .filter((target) => target.key !== 'accessories_out_of_scope' && !isConfiguredTarget(portal, target))
    .map((target) => target.key);
  if (unconfigured.length > 0) notes.push(`not configured for SOW target(s): ${unconfigured.join(', ')}`);
  const reasons = exclusionBreakdown(rows);
  if (Object.keys(reasons).length > 0) {
    notes.push(`AI ineligibility: ${Object.entries(reasons).map(([reason, count]) => `${reason}=${count}`).join(', ')}`);
  }
  if (portal === 'vogue') notes.push('editorial-heavy portal; only product/catalog image rows count toward SOW coverage');
  return notes;
}

function targetNotes(portal: string, target: (typeof targetSpecs)[number], rows: FashionImageMetadata[]): string[] {
  const notes: string[] = [];
  if (!isConfiguredTarget(portal, target)) notes.push('no configured scrape target');
  if (rows.length === 0) notes.push('no metadata rows for target');
  if (rows.some(isBlockedRow)) notes.push('blocked rows present');
  if (rows.some(isDuplicateRow) && !rows.some((row) => row.download_status === 'success')) notes.push('only duplicate rows collected');
  if (rows.some(isLowResolutionRow)) notes.push('low or unreadable image resolution');
  return notes;
}

function isConfiguredTarget(portal: string, target: (typeof targetSpecs)[number]): boolean {
  const config = portals[portal as keyof typeof portals];
  if (!config) return false;
  return config.scrapeTargets.some((entry) =>
    target.category ? entry.category === target.category && entry.position === target.position : entry.position === target.position,
  );
}

function renderMarkdown(audit: CoverageAudit): string {
  return [
    '# BRIDGE Phase 2 Coverage Audit',
    '',
    `Generated: ${audit.generated_at}`,
    `Week: ${audit.week}`,
    '',
    '| Portal | Status | Target Progress | Total Records | Success | Failed | Blocked | Duplicates | Accessories Ignored | Unknown Ignored | AI Eligible | Out of Scope | Low Resolution | Metadata File | Bucket Distribution | Notes |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |',
    ...audit.portals.map(
      (portal) =>
        `| ${portal.portal} | ${portal.status} | ${portal.target_progress} | ${portal.total_records} | ${portal.success_count} | ${portal.failed_count} | ${portal.blocked_count} | ${portal.duplicate_count} | ${portal.accessories_ignored_count} | ${portal.unknown_ignored_count} | ${portal.ai_eligible_count} | ${portal.out_of_scope_count} | ${portal.low_resolution_count} | ${portal.metadata_file || 'missing'} | ${bucketSummary(portal.bucket_counts)} | ${portal.notes.join('; ') || 'none'} |`,
    ),
    '',
    '## SOW Target Coverage',
    '',
    '| Portal | Women Upper | Women Lower | Women Footwear | Men Upper | Men Lower | Men Footwear | Kids Upper | Kids Lower | Kids Footwear | Accessories Out Of Scope |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...audit.portals.map(
      (portal) =>
        `| ${portal.portal} | ${targetCell(portal.targets.women_upper)} | ${targetCell(portal.targets.women_lower)} | ${targetCell(portal.targets.women_footwear)} | ${targetCell(portal.targets.men_upper)} | ${targetCell(portal.targets.men_lower)} | ${targetCell(portal.targets.men_footwear)} | ${targetCell(portal.targets.kids_upper)} | ${targetCell(portal.targets.kids_lower)} | ${targetCell(portal.targets.kids_footwear)} | ${targetCell(portal.targets.accessories_out_of_scope)} |`,
    ),
    '',
  ].join('\n');
}

function renderConsole(audit: CoverageAudit): string {
  return [
    `Coverage audit generated for ${audit.week}`,
    `Markdown: data/reports/week=${audit.week}/coverage-audit.md`,
    `JSON: data/reports/week=${audit.week}/coverage-audit.json`,
    '',
    'Portal | Status | Target | Total | Success | Failed | Blocked | Duplicates | Accessories Ignored | Unknown Ignored | AI Eligible | Out Of Scope | Low Resolution',
    ...audit.portals.map(
      (portal) =>
        `${portal.portal} | ${portal.status} | ${portal.target_progress} | ${portal.total_records} | ${portal.success_count} | ${portal.failed_count} | ${portal.blocked_count} | ${portal.duplicate_count} | ${portal.accessories_ignored_count} | ${portal.unknown_ignored_count} | ${portal.ai_eligible_count} | ${portal.out_of_scope_count} | ${portal.low_resolution_count}`,
    ),
  ].join('\n');
}

function targetCell(target: TargetCoverage): string {
  return `${target.status} (${target.success_count}/${target.failed_count}/${target.blocked_count}/${target.duplicate_count})`;
}

function totalCoverage(portalsCoverage: PortalCoverage[]): CoverageAudit['totals'] {
  return portalsCoverage.reduce(
    (acc, portal) => ({
      total_records: acc.total_records + portal.total_records,
      success_count: acc.success_count + portal.success_count,
      failed_count: acc.failed_count + portal.failed_count,
      blocked_count: acc.blocked_count + portal.blocked_count,
      duplicate_count: acc.duplicate_count + portal.duplicate_count,
      target_progress: `${acc.valid_in_scope_count + portal.valid_in_scope_count}/100`,
      valid_in_scope_count: acc.valid_in_scope_count + portal.valid_in_scope_count,
      accessories_ignored_count: acc.accessories_ignored_count + portal.accessories_ignored_count,
      unknown_ignored_count: acc.unknown_ignored_count + portal.unknown_ignored_count,
      bucket_counts: mergeBucketCounts(acc.bucket_counts, portal.bucket_counts),
      ai_eligible_count: acc.ai_eligible_count + portal.ai_eligible_count,
      out_of_scope_count: acc.out_of_scope_count + portal.out_of_scope_count,
      low_resolution_count: acc.low_resolution_count + portal.low_resolution_count,
    }),
    {
      total_records: 0,
      success_count: 0,
      failed_count: 0,
      blocked_count: 0,
      duplicate_count: 0,
      target_progress: '0/100',
      valid_in_scope_count: 0,
      accessories_ignored_count: 0,
      unknown_ignored_count: 0,
      bucket_counts: emptyBucketCounts(),
      ai_eligible_count: 0,
      out_of_scope_count: 0,
      low_resolution_count: 0,
    },
  );
}

function mergeBucketCounts(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const merged = { ...a };
  for (const bucket of targetBuckets) {
    merged[bucket] = (merged[bucket] ?? 0) + (b[bucket] ?? 0);
  }
  return merged;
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
  const headerValues = sheet.getRow(1).values;
  const actualHeaders = Array.isArray(headerValues) ? headerValues.slice(1).map(String) : [];
  const rows: FashionImageMetadata[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    rows.push(
      Object.fromEntries(
        metadataFields.map((field) => {
          const index = actualHeaders.indexOf(field);
          return [field, index >= 0 ? cellValue(row.getCell(index + 1).value) : ''];
        }),
      ) as unknown as FashionImageMetadata,
    );
  }
  return rows;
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
  return argv.find((value) => value.startsWith('--week='))?.slice('--week='.length);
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

function isBlockedRow(row: FashionImageMetadata): boolean {
  return Boolean(row.blocked_status && row.blocked_status !== 'none');
}

function isDuplicateRow(row: FashionImageMetadata): boolean {
  return booleanValue(row.is_duplicate) || isDuplicateStatus(row.download_status);
}

function bucketCountsFromRows(rows: FashionImageMetadata[]): Record<string, number> {
  const counts = emptyBucketCounts();
  for (const row of rows.filter(isSuccessfulInScopeRecord)) {
    const bucket = row.target_bucket ?? '';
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

function exclusionBreakdown(rows: FashionImageMetadata[]): Record<string, number> {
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

function booleanValue(value: unknown): boolean {
  return value === true || String(value).toLowerCase() === 'true';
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
  generateCoverageAudit(parseWeekArg(process.argv.slice(2)))
    .then((audit) => console.log(renderConsole(audit)))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
