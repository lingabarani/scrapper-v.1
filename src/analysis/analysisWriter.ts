import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { AiAnalysisInputRecord, AiAnalysisRejectedRecord } from './analysisSchema.js';
import { analysisInputFields, analysisRejectedFields } from './analysisSchema.js';

const widthByField: Partial<Record<keyof AiAnalysisInputRecord, number>> = {
  image_id: 66,
  week: 12,
  portal: 14,
  image_url: 64,
  local_file_path: 72,
  s3_image_key: 72,
  product_name: 56,
  brand: 18,
  design_attributes: 32,
  ai_confidence_score: 20,
  ai_processed_at: 24,
};

export interface AnalysisOutputPaths {
  jsonPath: string;
  xlsxPath: string;
  rejectedJsonPath: string;
  rejectedXlsxPath: string;
}

export function processedAnalysisDir(week: string): string {
  return path.resolve(process.cwd(), 'data', 'processed', `week=${week}`);
}

export function analysisOutputPaths(week: string): AnalysisOutputPaths {
  const outputDir = processedAnalysisDir(week);
  return {
    jsonPath: path.join(outputDir, 'ai-analysis-input.json'),
    xlsxPath: path.join(outputDir, 'ai-analysis-input.xlsx'),
    rejectedJsonPath: path.join(outputDir, 'ai-analysis-rejected.json'),
    rejectedXlsxPath: path.join(outputDir, 'ai-analysis-rejected.xlsx'),
  };
}

export async function writeAnalysisInputs(
  week: string,
  eligibleRecords: AiAnalysisInputRecord[],
  rejectedRecords: AiAnalysisRejectedRecord[],
): Promise<AnalysisOutputPaths> {
  const outputPaths = analysisOutputPaths(week);
  await mkdir(path.dirname(outputPaths.jsonPath), { recursive: true });
  await Promise.all([
    writeJson(outputPaths.jsonPath, eligibleRecords),
    writeWorkbook(outputPaths.xlsxPath, eligibleRecords, 'ai_analysis_input', analysisInputFields),
    writeJson(outputPaths.rejectedJsonPath, rejectedRecords),
    writeWorkbook(outputPaths.rejectedXlsxPath, rejectedRecords, 'ai_analysis_rejected', analysisRejectedFields),
  ]);
  return outputPaths;
}

async function writeJson(filePath: string, records: AiAnalysisInputRecord[] | AiAnalysisRejectedRecord[]): Promise<void> {
  await writeFile(filePath, `${JSON.stringify(records, null, 2)}\n`, 'utf8');
}

async function writeWorkbook<T extends AiAnalysisInputRecord | AiAnalysisRejectedRecord>(
  filePath: string,
  records: T[],
  sheetName: string,
  fields: ReadonlyArray<keyof T>,
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = fields.map((field) => ({
    header: String(field),
    key: String(field),
    width: widthByField[field as keyof AiAnalysisInputRecord] ?? (field === 'rejection_reason' ? 34 : 18),
  }));
  sheet.addRows(records);
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  await workbook.xlsx.writeFile(filePath);
}
