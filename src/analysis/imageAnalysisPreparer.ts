import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import type { AiAnalysisInputRecord } from './analysisSchema.js';
import { writeAnalysisInputs } from './analysisWriter.js';

interface PreparationResult {
  week: string;
  metadataPath: string;
  recordsRead: number;
  exportedRecords: number;
  jsonPath: string;
  xlsxPath: string;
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
  const aiRecords = rows.filter((row) => isTrue(row.ai_eligible)).map(toAnalysisInputRecord);
  const outputPaths = await writeAnalysisInputs(latestMetadata.week, aiRecords);

  return {
    week: latestMetadata.week,
    metadataPath: latestMetadata.metadataPath,
    recordsRead,
    exportedRecords: aiRecords.length,
    jsonPath: outputPaths.jsonPath,
    xlsxPath: outputPaths.xlsxPath,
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

function isTrue(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === 'number') return value === 1;
  return String(value).trim().toLowerCase() === 'true';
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
      console.log(`AI-eligible records exported: ${result.exportedRecords}`);
      console.log(`JSON output: ${result.jsonPath}`);
      console.log(`Excel output: ${result.xlsxPath}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
