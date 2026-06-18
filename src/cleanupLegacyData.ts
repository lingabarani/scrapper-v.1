import { rm } from 'node:fs/promises';
import path from 'node:path';
import { portalKeys } from './config/portals.js';
import { logger } from './utils/logger.js';

const dataRoot = path.resolve(process.cwd(), 'data');

for (const portal of portalKeys) {
  const target = path.resolve(dataRoot, portal);
  if (!isDirectPortalDataDir(target, portal)) {
    throw new Error(`Refusing to remove unexpected path: ${target}`);
  }
  await rm(target, { recursive: true, force: true });
  logger.info('Removed legacy direct portal data folder if present', { path: target });
}

function isDirectPortalDataDir(target: string, portal: string): boolean {
  return target === path.resolve(dataRoot, portal);
}
