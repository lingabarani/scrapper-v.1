import ExcelJS from 'exceljs';
import path from 'node:path';
import type { MetadataRecord } from '../types/metadata.js';
import { metadataFields } from '../config/metadataSchema.js';
import { combinedMetadataPath, portalMetadataPath } from '../utils/fileManager.js';
import { logger } from '../utils/logger.js';

const widthByField: Record<string, number> = {
  image_id: 66,
  scraper_run_id: 38,
  week: 12,
  portal: 14,
  source_page_url: 56,
  image_url: 64,
  local_file_path: 64,
  s3_image_key: 64,
  error_message: 44,
  timestamp_downloaded: 26,
};

export async function writePortalMetadata(portal: string, week: string, records: MetadataRecord[]): Promise<string> {
  const outputPath = portalMetadataPath(portal, week);
  return writeWorkbookWithFallback(outputPath, records);
}

export async function writeCombinedMetadata(week: string, records: MetadataRecord[]): Promise<string> {
  const outputPath = combinedMetadataPath(week);
  return writeWorkbookWithFallback(outputPath, records);
}

export async function writeMetadataFiles(week: string, records: MetadataRecord[]): Promise<void> {
  const portals = [...new Set(records.map((record) => record.portal))];
  for (const portal of portals) {
    await writePortalMetadata(portal, week, records.filter((record) => record.portal === portal));
  }
  await writeCombinedMetadata(week, records);
}

async function writeWorkbook(filePath: string, records: MetadataRecord[]): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('metadata');
  sheet.columns = metadataFields.map((field) => ({
    header: field,
    key: field,
    width: widthByField[field] ?? 18,
  }));
  sheet.addRows(records.map((record) => normalizeRecord(record)));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  await workbook.xlsx.writeFile(filePath);
}

async function writeWorkbookWithFallback(filePath: string, records: MetadataRecord[]): Promise<string> {
  try {
    await writeWorkbook(filePath, records);
    return filePath;
  } catch (error) {
    if (!isLockedFileError(error)) throw error;
    const fallbackPath = timestampedWorkbookPath(filePath);
    logger.warn('Excel file is locked. Close Excel before rerun.', {
      targetPath: filePath,
      fallbackPath,
      error: error instanceof Error ? error.message : String(error),
    });
    await writeWorkbook(fallbackPath, records);
    return fallbackPath;
  }
}

function isLockedFileError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && String((error as { code?: unknown }).code) === 'EBUSY');
}

function timestampedWorkbookPath(filePath: string): string {
  const parsed = path.parse(filePath);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, '');
  return path.join(parsed.dir, `${parsed.name}_${stamp}${parsed.ext}`);
}

function normalizeRecord(record: MetadataRecord): Record<string, string | number | boolean> {
  return Object.fromEntries(
    metadataFields.map((field) => {
      const value = record[field];
      return [field, value === undefined || value === null ? '' : value];
    }),
  );
}
