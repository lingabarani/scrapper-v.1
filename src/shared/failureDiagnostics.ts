import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright';
import type { BlockedPageStatus } from './blockedPageClassifier.js';
import { dataDir } from '../utils/fileManager.js';
import { logger } from '../utils/logger.js';

export interface FailureDiagnosticsInput {
  week: string;
  portal: string;
  blockedStatus: BlockedPageStatus;
  finalUrl: string;
  pageTitle: string;
  bodySnippet: string;
  html?: string;
  screenshot?: Buffer;
  reason?: string;
  retryCount?: number;
}

export async function saveFailureDiagnostics(input: FailureDiagnosticsInput): Promise<string> {
  const timestamp = new Date().toISOString();
  const safeTimestamp = timestamp.replace(/[:.]/g, '-');
  const dir = path.join(dataDir(), 'reports', `week=${input.week}`, 'diagnostics', `portal=${input.portal}`);
  await mkdir(dir, { recursive: true });

  const baseName = `${safeTimestamp}_${input.blockedStatus}`;
  const manifestPath = path.join(dir, `${baseName}.json`);
  const manifest = {
    blocked_status: input.blockedStatus,
    portal: input.portal,
    final_url: input.finalUrl,
    page_title: input.pageTitle,
    body_snippet: input.bodySnippet.slice(0, 2000),
    timestamp,
    retry_count: input.retryCount ?? 0,
    reason: input.reason ?? '',
    screenshot_path: input.screenshot ? path.join(dir, `${baseName}.png`) : '',
    html_path: input.html ? path.join(dir, `${baseName}.html`) : '',
  };

  if (input.screenshot) await writeFile(manifest.screenshot_path, input.screenshot);
  if (input.html) await writeFile(manifest.html_path, input.html, 'utf8');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifestPath;
}

export async function capturePlaywrightFailureDiagnostics(
  page: Page,
  input: Omit<FailureDiagnosticsInput, 'finalUrl' | 'pageTitle' | 'bodySnippet' | 'html' | 'screenshot'> & {
    finalUrl?: string;
    pageTitle?: string;
    bodySnippet?: string;
  },
): Promise<string | undefined> {
  try {
    const pageTitle = input.pageTitle ?? (await page.title().catch(() => ''));
    const bodySnippet =
      input.bodySnippet ??
      ((await page.locator('body').textContent({ timeout: 3000 }).catch(() => '')) ?? '').slice(0, 2000);
    const html = await page.content().catch(() => undefined);
    const screenshot = await page.screenshot({ fullPage: true }).catch(() => undefined);
    return await saveFailureDiagnostics({
      ...input,
      finalUrl: input.finalUrl ?? page.url(),
      pageTitle,
      bodySnippet,
      html,
      screenshot,
    });
  } catch (error) {
    logger.warn('Failure diagnostics capture failed', {
      portal: input.portal,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}
