import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Category, Position } from '../types/metadata.js';

export function dataDir(): string {
  return path.resolve(process.cwd(), 'data');
}

export function rawImagesDir(week: string, portal: string, category: Category, position: Position): string {
  return path.join(dataDir(), 'raw-images', `week=${week}`, `portal=${portal}`, `category=${category}`, `position=${position}`);
}

export function metadataDir(week: string): string {
  return path.join(dataDir(), 'metadata', `week=${week}`);
}

export function reportsDir(): string {
  return path.join(dataDir(), 'reports');
}

export function logsDir(): string {
  return path.join(dataDir(), 'logs');
}

export function indexDir(): string {
  return path.join(dataDir(), 'index');
}

export function portalMetadataPath(portal: string, week = currentIsoWeek()): string {
  return path.join(metadataDir(week), `${portal}_metadata.xlsx`);
}

export function combinedMetadataPath(week = currentIsoWeek()): string {
  return path.join(metadataDir(week), 'all_portals_metadata.xlsx');
}

export function s3ImageKey(week: string, portal: string, category: Category, position: Position, fileName: string): string {
  return `raw-images/week=${week}/portal=${portal}/category=${category}/position=${position}/${fileName}`;
}

export async function ensureOutputBase(week: string): Promise<void> {
  await mkdir(metadataDir(week), { recursive: true });
  await mkdir(indexDir(), { recursive: true });
  await mkdir(reportsDir(), { recursive: true });
  await mkdir(logsDir(), { recursive: true });
}

export async function ensureImageOutput(week: string, portal: string, category: Category, position: Position): Promise<string> {
  const dir = rawImagesDir(week, portal, category, position);
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function ensurePortalOutput(portal: string, week = currentIsoWeek()): Promise<void> {
  await ensureOutputBase(week);
  await mkdir(path.join(dataDir(), 'raw-images', `week=${week}`, `portal=${portal}`), { recursive: true });
}

function currentIsoWeek(): string {
  const now = new Date();
  const utc = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
