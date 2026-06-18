import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

type WorkbookRow = Record<string, unknown>;

interface CountRow {
  key: string;
  count: number;
}

interface PortalSummaryRow {
  portal: string;
  eligible: number;
  rejected: number;
  total: number;
  percentageEligible: number;
}

interface RejectionSummary {
  week: string;
  generatedAt: string;
  inputPaths: {
    eligibleWorkbook: string;
    rejectedWorkbook: string;
    metadataWorkbook: string;
  };
  outputPaths: {
    markdown: string;
    json: string;
  };
  totals: {
    totalRecords: number;
    eligibleCount: number;
    rejectedCount: number;
    percentageEligible: number;
  };
  groupings: {
    rejectionReason: CountRow[];
    portal: CountRow[];
    downloadStatus: CountRow[];
    category: CountRow[];
    position: CountRow[];
  };
  topRejectionReasons: CountRow[];
  portalEligibleVsRejected: PortalSummaryRow[];
}

const weekDirPattern = /^week=(\d{4})-W(\d{2})$/;

export async function generateRejectionSummary(): Promise<RejectionSummary> {
  const week = await findLatestProcessedWeek();
  const processedDir = path.resolve(process.cwd(), 'data', 'processed', `week=${week}`);
  const eligibleWorkbook = path.join(processedDir, 'ai-analysis-input.xlsx');
  const rejectedWorkbook = path.join(processedDir, 'ai-analysis-rejected.xlsx');
  const metadataWorkbook = path.resolve(process.cwd(), 'data', 'metadata', `week=${week}`, 'all_portals_metadata.xlsx');
  const markdownPath = path.join(processedDir, 'ai-analysis-rejection-summary.md');
  const jsonPath = path.join(processedDir, 'ai-analysis-rejection-summary.json');

  const [eligibleRows, rejectedRows, metadataRows] = await Promise.all([
    readWorkbookRows(eligibleWorkbook),
    readWorkbookRows(rejectedWorkbook),
    readWorkbookRows(metadataWorkbook),
  ]);

  const metadataByImageId = new Map(metadataRows.map((row) => [cellToString(row.image_id), row]));
  const rejectedWithMetadata = rejectedRows.map((row) => ({
    row,
    metadata: metadataByImageId.get(cellToString(row.image_id)),
  }));

  const eligibleCount = eligibleRows.length;
  const rejectedCount = rejectedRows.length;
  const totalRecords = eligibleCount + rejectedCount;
  const portalEligibleVsRejected = buildPortalEligibleVsRejected(eligibleRows, rejectedRows);

  const summary: RejectionSummary = {
    week,
    generatedAt: new Date().toISOString(),
    inputPaths: {
      eligibleWorkbook,
      rejectedWorkbook,
      metadataWorkbook,
    },
    outputPaths: {
      markdown: markdownPath,
      json: jsonPath,
    },
    totals: {
      totalRecords,
      eligibleCount,
      rejectedCount,
      percentageEligible: percentage(eligibleCount, totalRecords),
    },
    groupings: {
      rejectionReason: countBy(rejectedRows, (row) => cellToString(row.rejection_reason) || 'unknown'),
      portal: countBy(rejectedRows, (row) => cellToString(row.portal) || 'unknown'),
      downloadStatus: countBy(
        rejectedWithMetadata,
        ({ metadata }) => cellToString(metadata?.download_status) || 'unknown',
      ),
      category: countBy(rejectedRows, (row) => cellToString(row.category) || 'unknown'),
      position: countBy(rejectedRows, (row) => cellToString(row.position) || 'unknown'),
    },
    topRejectionReasons: [],
    portalEligibleVsRejected,
  };
  summary.topRejectionReasons = summary.groupings.rejectionReason.slice(0, 5);

  await Promise.all([
    writeFile(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8'),
    writeFile(markdownPath, renderMarkdown(summary), 'utf8'),
  ]);

  return summary;
}

async function findLatestProcessedWeek(): Promise<string> {
  const processedRoot = path.resolve(process.cwd(), 'data', 'processed');
  const entries = await readdir(processedRoot, { withFileTypes: true });
  const weekDirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const match = weekDirPattern.exec(entry.name);
      if (!match) return undefined;
      return {
        week: `${match[1]}-W${match[2]}`,
        sortKey: Number(`${match[1]}${match[2]}`),
      };
    })
    .filter((entry): entry is { week: string; sortKey: number } => Boolean(entry))
    .sort((a, b) => b.sortKey - a.sortKey);

  const latest = weekDirs[0];
  if (!latest) {
    throw new Error(`No weekly processed directories found in ${processedRoot}`);
  }
  return latest.week;
}

async function readWorkbookRows(filePath: string): Promise<WorkbookRow[]> {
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
    headers.forEach((header, index) => {
      record[header] = row.getCell(index + 1).value;
    });
    rows.push(record);
  });
  return rows;
}

function buildPortalEligibleVsRejected(eligibleRows: WorkbookRow[], rejectedRows: WorkbookRow[]): PortalSummaryRow[] {
  const portals = new Set([
    ...eligibleRows.map((row) => cellToString(row.portal) || 'unknown'),
    ...rejectedRows.map((row) => cellToString(row.portal) || 'unknown'),
  ]);

  return [...portals]
    .sort()
    .map((portal) => {
      const eligible = eligibleRows.filter((row) => (cellToString(row.portal) || 'unknown') === portal).length;
      const rejected = rejectedRows.filter((row) => (cellToString(row.portal) || 'unknown') === portal).length;
      const total = eligible + rejected;
      return {
        portal,
        eligible,
        rejected,
        total,
        percentageEligible: percentage(eligible, total),
      };
    });
}

function countBy<T>(rows: T[], getKey: (row: T) => string): CountRow[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = getKey(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

function percentage(numerator: number, denominator: number): number {
  if (denominator === 0) return 0;
  return Number(((numerator / denominator) * 100).toFixed(2));
}

function renderMarkdown(summary: RejectionSummary): string {
  return [
    `# AI Analysis Rejection Summary`,
    ``,
    `Week: ${summary.week}`,
    `Generated at: ${summary.generatedAt}`,
    ``,
    `## Totals`,
    ``,
    `| Metric | Value |`,
    `| --- | ---: |`,
    `| Total records | ${summary.totals.totalRecords} |`,
    `| Eligible count | ${summary.totals.eligibleCount} |`,
    `| Rejected count | ${summary.totals.rejectedCount} |`,
    `| Percentage eligible | ${summary.totals.percentageEligible}% |`,
    ``,
    `## Top 5 Rejection Reasons`,
    ``,
    renderCountTable(summary.topRejectionReasons, 'Rejection reason'),
    ``,
    `## Portal-Wise Eligible vs Rejected`,
    ``,
    renderPortalTable(summary.portalEligibleVsRejected),
    ``,
    `## Rejection Reason Counts`,
    ``,
    renderCountTable(summary.groupings.rejectionReason, 'Rejection reason'),
    ``,
    `## Portal Counts`,
    ``,
    renderCountTable(summary.groupings.portal, 'Portal'),
    ``,
    `## Download Status Counts`,
    ``,
    renderCountTable(summary.groupings.downloadStatus, 'Download status'),
    ``,
    `## Category Counts`,
    ``,
    renderCountTable(summary.groupings.category, 'Category'),
    ``,
    `## Position Counts`,
    ``,
    renderCountTable(summary.groupings.position, 'Position'),
    ``,
    `## Inputs`,
    ``,
    `- Eligible workbook: ${summary.inputPaths.eligibleWorkbook}`,
    `- Rejected workbook: ${summary.inputPaths.rejectedWorkbook}`,
    `- Metadata workbook: ${summary.inputPaths.metadataWorkbook}`,
    ``,
  ].join('\n');
}

function renderCountTable(rows: CountRow[], label: string): string {
  if (rows.length === 0) return `_No records._`;
  return [`| ${label} | Count |`, `| --- | ---: |`, ...rows.map((row) => `| ${escapeMarkdown(row.key)} | ${row.count} |`)].join(
    '\n',
  );
}

function renderPortalTable(rows: PortalSummaryRow[]): string {
  if (rows.length === 0) return `_No records._`;
  return [
    `| Portal | Eligible | Rejected | Total | Eligible % |`,
    `| --- | ---: | ---: | ---: | ---: |`,
    ...rows.map(
      (row) => `| ${escapeMarkdown(row.portal)} | ${row.eligible} | ${row.rejected} | ${row.total} | ${row.percentageEligible}% |`,
    ),
  ].join('\n');
}

function escapeMarkdown(value: string): string {
  return value.replace(/\|/g, '\\|');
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
  generateRejectionSummary()
    .then((summary) => {
      console.log(`AI rejection summary generated for ${summary.week}`);
      console.log(`Total records: ${summary.totals.totalRecords}`);
      console.log(`Eligible count: ${summary.totals.eligibleCount}`);
      console.log(`Rejected count: ${summary.totals.rejectedCount}`);
      console.log(`Percentage eligible: ${summary.totals.percentageEligible}%`);
      console.log(`Markdown output: ${summary.outputPaths.markdown}`);
      console.log(`JSON output: ${summary.outputPaths.json}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
