import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { logger } from './utils/logger.js';

const week = currentIsoWeek();
const dataRoot = path.resolve(process.cwd(), 'data');
const targets = [
  path.resolve(dataRoot, 'metadata', `week=${week}`),
  path.resolve(dataRoot, 'reports', `week=${week}`),
];

for (const target of targets) {
  if (!isAllowedCurrentWeekPath(target)) {
    throw new Error(`Refusing to remove unexpected path: ${target}`);
  }
  await removePath(target);
  logger.info('Removed current-week generated metadata/report folder if present', { path: target });
}

function isAllowedCurrentWeekPath(target: string): boolean {
  return (
    target === path.resolve(dataRoot, 'metadata', `week=${week}`) ||
    target === path.resolve(dataRoot, 'reports', `week=${week}`)
  );
}

async function removePath(target: string): Promise<void> {
  try {
    await rm(target, { recursive: true, force: true });
  } catch (error) {
    if (!isLockedFileError(error)) throw error;
    logger.warn('Excel file is locked. Close Excel before rerun.', {
      path: lockedPath(error) || target,
      error: error instanceof Error ? error.message : String(error),
    });
    await removeUnlockedChildren(target);
  }
}

async function removeUnlockedChildren(directory: string): Promise<void> {
  let entries: Array<{ name: string }> = [];
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const child = path.join(directory, entry.name);
    try {
      await rm(child, { recursive: true, force: true });
    } catch (error) {
      if (!isLockedFileError(error)) throw error;
      logger.warn('Excel file is locked. Close Excel before rerun.', {
        path: lockedPath(error) || child,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

function isLockedFileError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && String((error as { code?: unknown }).code) === 'EBUSY');
}

function lockedPath(error: unknown): string {
  return error && typeof error === 'object' && 'path' in error ? String((error as { path?: unknown }).path) : '';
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
