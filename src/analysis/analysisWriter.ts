import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { AiAnalysisInputRecord } from './analysisSchema.js';
import { analysisInputFields } from './analysisSchema.js';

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
}

export function processedAnalysisDir(week: string): string {
  return path.resolve(process.cwd(), 'data', 'processed', `week=${week}`);
}

export function analysisOutputPaths(week: string): AnalysisOutputPaths {
  const outputDir = processedAnalysisDir(week);
  return {
    jsonPath: path.join(outputDir, 'ai-analysis-input.json'),
    xlsxPath: path.join(outputDir, 'ai-analysis-input.xlsx'),
  };
}

export async function writeAnalysisInputs(week: string, records: AiAnalysisInputRecord[]): Promise<AnalysisOutputPaths> {
  const outputPaths = analysisOutputPaths(week);
  await mkdir(path.dirname(outputPaths.jsonPath), { recursive: true });
  await Promise.all([writeJson(outputPaths.jsonPath, records), writeWorkbook(outputPaths.xlsxPath, records)]);
  return outputPaths;
}

async function writeJson(filePath: string, records: AiAnalysisInputRecord[]): Promise<void> {
  await writeFile(filePath, `${JSON.stringify(records, null, 2)}\n`, 'utf8');
}

async function writeWorkbook(filePath: string, records: AiAnalysisInputRecord[]): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('ai_analysis_input');
  sheet.columns = analysisInputFields.map((field) => ({
    header: field,
    key: field,
    width: widthByField[field] ?? 18,
  }));
  sheet.addRows(records);
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  await workbook.xlsx.writeFile(filePath);
}
