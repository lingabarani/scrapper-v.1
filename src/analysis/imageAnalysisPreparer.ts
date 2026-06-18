import { access, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import type { AiAnalysisInputRecord, AiAnalysisRejectedRecord } from './analysisSchema.js';
import { writeAnalysisInputs } from './analysisWriter.js';

interface PreparationResult {
  week: string;
  metadataPath: string;
  recordsRead: number;
  eligibleRecords: number;
  rejectedRecords: number;
  jsonPath: string;
  xlsxPath: string;
  rejectedJsonPath: string;
  rejectedXlsxPath: string;
}

type WorkbookRow = Record<string, unknown>;

const sourceFields = [
  'image_id',
  'week',
  'portal',
  'category',
  'position',
  'subcategory',
  'garment_type',
  'image_url',
  'local_file_path',
  's3_image_key',
  'product_name',
  'brand',
] as const;

const weekDirPattern = /^week=(\d{4})-W(\d{2})$/;

export async function prepareImageAnalysisInputs(): Promise<PreparationResult> {
  const latestMetadata = await findLatestWeeklyMetadata();
  const { recordsRead, rows } = await readMetadataRows(latestMetadata.metadataPath);
  const evaluatedRows = await Promise.all(rows.map(evaluateRow));
  const aiRecords = evaluatedRows
    .filter((row): row is { record: AiAnalysisInputRecord; rejectionReason: '' } => row.rejectionReason === '')
    .map((row) => row.record);
  const rejectedRecords = evaluatedRows
    .filter((row): row is { record: AiAnalysisInputRecord; rejectionReason: string } => row.rejectionReason !== '')
    .map((row) => ({
      ...row.record,
      rejection_reason: row.rejectionReason,
    }));
  const outputPaths = await writeAnalysisInputs(latestMetadata.week, aiRecords, rejectedRecords);

  return {
    week: latestMetadata.week,
    metadataPath: latestMetadata.metadataPath,
    recordsRead,
    eligibleRecords: aiRecords.length,
    rejectedRecords: rejectedRecords.length,
    jsonPath: outputPaths.jsonPath,
    xlsxPath: outputPaths.xlsxPath,
    rejectedJsonPath: outputPaths.rejectedJsonPath,
    rejectedXlsxPath: outputPaths.rejectedXlsxPath,
  };
}

async function findLatestWeeklyMetadata(): Promise<{ week: string; metadataPath: string }> {
  const metadataRoot = path.resolve(process.cwd(), 'data', 'metadata');
  const entries = await readdir(metadataRoot, { withFileTypes: true });
  const weekDirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const match = weekDirPattern.exec(entry.name);
      if (!match) return undefined;
      const week = `${match[1]}-W${match[2]}`;
      return {
        week,
        sortKey: Number(`${match[1]}${match[2]}`),
        metadataPath: path.join(metadataRoot, entry.name, 'all_portals_metadata.xlsx'),
      };
    })
    .filter((entry): entry is { week: string; sortKey: number; metadataPath: string } => Boolean(entry))
    .sort((a, b) => b.sortKey - a.sortKey);

  const latest = weekDirs[0];
  if (!latest) {
    throw new Error(`No weekly metadata directories found in ${metadataRoot}`);
  }

  return {
    week: latest.week,
    metadataPath: latest.metadataPath,
  };
}

async function readMetadataRows(filePath: string): Promise<{ recordsRead: number; rows: WorkbookRow[] }> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new Error(`No worksheets found in ${filePath}`);
  }

  const headerValues = sheet.getRow(1).values;
  const headers = (Array.isArray(headerValues) ? headerValues.slice(1) : []).map((value: unknown) => String(value));
  const rows: WorkbookRow[] = [];

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const record: WorkbookRow = {};
    headers.forEach((header: string, index: number) => {
      record[header] = row.getCell(index + 1).value;
    });
    rows.push(record);
  });

  return {
    recordsRead: rows.length,
    rows,
  };
}

function toAnalysisInputRecord(row: WorkbookRow): AiAnalysisInputRecord {
  return {
    ...Object.fromEntries(sourceFields.map((field) => [field, cellToString(row[field])])),
    predominant_color: '',
    pattern_type: '',
    design_attributes: '',
    ai_confidence_score: '',
    ai_model: '',
    ai_processed_at: '',
    ai_status: '',
  } as AiAnalysisInputRecord;
}

async function evaluateRow(row: WorkbookRow): Promise<{ record: AiAnalysisInputRecord; rejectionReason: string }> {
  const record = toAnalysisInputRecord(row);
  const rejectionReasons: string[] = [];
  const localFilePath = record.local_file_path.trim();

  if (cellToString(row.download_status).trim().toLowerCase() !== 'success') {
    rejectionReasons.push('download_status_not_success');
  }
  if (cellToBoolean(row.out_of_scope_for_ai_analysis)) {
    rejectionReasons.push('out_of_scope_for_ai_analysis');
  }
  if (!localFilePath) {
    rejectionReasons.push('missing_local_file_path');
  } else if (!(await fileExists(localFilePath))) {
    rejectionReasons.push('local_file_missing');
  }

  return {
    record,
    rejectionReason: rejectionReasons.join('; '),
  };
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function cellToBoolean(value: unknown): boolean {
  if (value === true) return true;
  if (value === false || value === undefined || value === null) return false;
  if (typeof value === 'number') return value !== 0;
  return ['true', '1', 'yes', 'y'].includes(cellToString(value).trim().toLowerCase());
}

function cellToString(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text;
    if ('result' in value) return cellToString(value.result);
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part: { text?: string }) => part.text ?? '').join('');
    }
  }
  return String(value);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareImageAnalysisInputs()
    .then((result) => {
      console.log(`Analysis input prepared for ${result.week}`);
      console.log(`Metadata source: ${result.metadataPath}`);
      console.log(`Records read: ${result.recordsRead}`);
      console.log(`Eligible records exported: ${result.eligibleRecords}`);
      console.log(`Rejected records exported: ${result.rejectedRecords}`);
      console.log(`Eligible JSON output: ${result.jsonPath}`);
      console.log(`Eligible Excel output: ${result.xlsxPath}`);
      console.log(`Rejected JSON output: ${result.rejectedJsonPath}`);
      console.log(`Rejected Excel output: ${result.rejectedXlsxPath}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
