import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { portalKeys } from '../config/portals.js';
import { metadataFields, type FashionImageMetadata } from '../config/metadataSchema.js';

interface PortalDuplicateSummary {
  portal: string;
  metadata_file: string;
  total_records: number;
  downloaded: number;
  skipped_duplicate_current_run: number;
  skipped_previous_week_duplicate: number;
  duplicate_rows: number;
  duplicate_rows_with_local_file_path: number;
  duplicate_rows_marked_new_image: number;
  duplicate_rows_with_success_status: number;
  unique_duplicate_hashes: number;
  notes: string[];
}

interface DuplicateDebugReport {
  week: string;
  generated_at: string;
  portals: PortalDuplicateSummary[];
  totals: Omit<PortalDuplicateSummary, 'portal' | 'metadata_file' | 'notes'>;
  analysis: string[];
}

export async function generateDuplicateDebugReport(requestedWeek?: string): Promise<DuplicateDebugReport> {
  const week = requestedWeek ?? (await latestMetadataWeek());
  const metadataDir = path.resolve(process.cwd(), 'data', 'metadata', `week=${week}`);
  const reportDir = path.resolve(process.cwd(), 'data', 'reports', `week=${week}`);
  const portals = await Promise.all(portalKeys.map((portal) => summarizePortal(portal, metadataDir)));
  const report: DuplicateDebugReport = {
    week,
    generated_at: new Date().toISOString(),
    portals,
    totals: totalSummary(portals),
    analysis: [
      'SHA-256 is calculated from downloaded bytes before any image is written.',
      'Current-run duplicates are checked by byte hash before registry duplicates.',
      'Registry duplicates are checked by byte hash before saving.',
      'The legacy src/utils/imageDownloader.ts only re-exports the shared downloader; it is not a separate save path.',
      'Duplicate rows may contain local_file_path because they reference the original saved file, not because the duplicate was saved again.',
      'If the same visual appears through a different CDN resize/transformation, the bytes can differ and the SHA-256 will differ; those variants are treated as distinct images.',
    ],
  };

  await mkdir(reportDir, { recursive: true });
  await writeFile(path.join(reportDir, 'duplicate-debug.md'), renderMarkdown(report), 'utf8');
  return report;
}

async function summarizePortal(portal: string, metadataDir: string): Promise<PortalDuplicateSummary> {
  const metadataFile = await newestPortalMetadataPath(portal, metadataDir);
  const rows = metadataFile ? await readPortalRows(metadataFile) : [];
  const duplicateRows = rows.filter(isDuplicateRow);
  const notes: string[] = [];
  const duplicateRowsMarkedNewImage = duplicateRows.filter((row) => booleanValue(row.is_new_image)).length;
  const duplicateRowsWithSuccessStatus = duplicateRows.filter((row) => row.download_status === 'success').length;

  if (!metadataFile) notes.push('metadata workbook missing');
  if (duplicateRowsMarkedNewImage > 0) notes.push('duplicate rows marked as new images; inspect downloader status assignment');
  if (duplicateRowsWithSuccessStatus > 0) notes.push('success rows also marked duplicate; inspect metadata generation');
  if (duplicateRows.length > 0 && duplicateRowsWithSuccessStatus === 0 && duplicateRowsMarkedNewImage === 0) {
    notes.push('duplicate metadata indicates skip-before-save behavior');
  }

  return {
    portal,
    metadata_file: metadataFile ? path.relative(process.cwd(), metadataFile) : '',
    total_records: rows.length,
    downloaded: rows.filter((row) => row.download_status === 'success').length,
    skipped_duplicate_current_run: rows.filter((row) => row.download_status === 'skipped_duplicate_current_run').length,
    skipped_previous_week_duplicate: rows.filter((row) => row.download_status === 'skipped_previous_week_duplicate').length,
    duplicate_rows: duplicateRows.length,
    duplicate_rows_with_local_file_path: duplicateRows.filter((row) => String(row.local_file_path || '').trim()).length,
    duplicate_rows_marked_new_image: duplicateRowsMarkedNewImage,
    duplicate_rows_with_success_status: duplicateRowsWithSuccessStatus,
    unique_duplicate_hashes: new Set(duplicateRows.map((row) => row.image_id).filter(Boolean)).size,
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

async function readPortalRows(filePath: string): Promise<FashionImageMetadata[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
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

function totalSummary(portals: PortalDuplicateSummary[]): DuplicateDebugReport['totals'] {
  return portals.reduce(
    (acc, portal) => ({
      total_records: acc.total_records + portal.total_records,
      downloaded: acc.downloaded + portal.downloaded,
      skipped_duplicate_current_run: acc.skipped_duplicate_current_run + portal.skipped_duplicate_current_run,
      skipped_previous_week_duplicate: acc.skipped_previous_week_duplicate + portal.skipped_previous_week_duplicate,
      duplicate_rows: acc.duplicate_rows + portal.duplicate_rows,
      duplicate_rows_with_local_file_path: acc.duplicate_rows_with_local_file_path + portal.duplicate_rows_with_local_file_path,
      duplicate_rows_marked_new_image: acc.duplicate_rows_marked_new_image + portal.duplicate_rows_marked_new_image,
      duplicate_rows_with_success_status: acc.duplicate_rows_with_success_status + portal.duplicate_rows_with_success_status,
      unique_duplicate_hashes: acc.unique_duplicate_hashes + portal.unique_duplicate_hashes,
    }),
    {
      total_records: 0,
      downloaded: 0,
      skipped_duplicate_current_run: 0,
      skipped_previous_week_duplicate: 0,
      duplicate_rows: 0,
      duplicate_rows_with_local_file_path: 0,
      duplicate_rows_marked_new_image: 0,
      duplicate_rows_with_success_status: 0,
      unique_duplicate_hashes: 0,
    },
  );
}

function renderMarkdown(report: DuplicateDebugReport): string {
  return [
    '# Duplicate Debug Report',
    '',
    `Generated: ${report.generated_at}`,
    `Week: ${report.week}`,
    '',
    '## Findings',
    '',
    ...report.analysis.map((line) => `- ${line}`),
    '',
    '## Portal Summary',
    '',
    '| Portal | Records | Downloaded | Current-Run Duplicates | Previous-Week Duplicates | Duplicate Rows | Duplicate Rows With Path | Duplicate Rows Marked New | Duplicate Rows With Success | Unique Duplicate Hashes | Metadata File | Notes |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |',
    ...report.portals.map(
      (portal) =>
        `| ${portal.portal} | ${portal.total_records} | ${portal.downloaded} | ${portal.skipped_duplicate_current_run} | ${portal.skipped_previous_week_duplicate} | ${portal.duplicate_rows} | ${portal.duplicate_rows_with_local_file_path} | ${portal.duplicate_rows_marked_new_image} | ${portal.duplicate_rows_with_success_status} | ${portal.unique_duplicate_hashes} | ${portal.metadata_file || 'missing'} | ${portal.notes.join('; ') || 'none'} |`,
    ),
    '',
    '## Totals',
    '',
    `- Total records: ${report.totals.total_records}`,
    `- Downloaded: ${report.totals.downloaded}`,
    `- Current-run duplicates: ${report.totals.skipped_duplicate_current_run}`,
    `- Previous-week duplicates: ${report.totals.skipped_previous_week_duplicate}`,
    `- Duplicate rows: ${report.totals.duplicate_rows}`,
    `- Duplicate rows with local_file_path: ${report.totals.duplicate_rows_with_local_file_path}`,
    `- Duplicate rows marked is_new_image=true: ${report.totals.duplicate_rows_marked_new_image}`,
    `- Duplicate rows with download_status=success: ${report.totals.duplicate_rows_with_success_status}`,
    '',
  ].join('\n');
}

function isDuplicateRow(row: FashionImageMetadata): boolean {
  return booleanValue(row.is_duplicate) || String(row.download_status).startsWith('skipped_duplicate');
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

function currentIsoWeek(): string {
  const now = new Date();
  const utc = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNumber).padStart(2, '0')}`;
}

function parseWeekArg(argv: string[]): string | undefined {
  return argv.find((value) => value.startsWith('--week='))?.slice('--week='.length);
}

function isDirectRun(): boolean {
  return Boolean(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url));
}

if (isDirectRun()) {
  generateDuplicateDebugReport(parseWeekArg(process.argv.slice(2)))
    .then((report) => {
      console.log(`Duplicate debug report generated for ${report.week}`);
      console.log(`Markdown: data/reports/week=${report.week}/duplicate-debug.md`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
