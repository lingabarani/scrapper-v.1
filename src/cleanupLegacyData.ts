import { rm, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { portalKeys } from './config/portals.js';
import { logger } from './utils/logger.js';

const dataRoot = path.resolve(process.cwd(), 'data');
const legacyPositionFolders = new Set([
  'position=upper_garment',
  'position=lower_garment',
  'position=footwear',
  'position=accessories',
  'position=outerwear',
  'position=underwear',
]);

// 1. Remove old root portal folders if present
for (const portal of portalKeys) {
  const target = path.resolve(dataRoot, portal);
  await rm(target, { recursive: true, force: true }).catch(() => {});
  logger.info('Cleaned legacy root portal folder if present', { path: target });
}

// 2. Recursively remove old position folders under data/raw-images
const rawImagesRoot = path.join(dataRoot, 'raw-images');

async function cleanPositionFolders(dir: string): Promise<void> {
  let entries: string[] = [];
  try {
    entries = await readdir(dir);
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry);
    try {
      const s = await stat(fullPath);
      if (s.isDirectory()) {
        if (legacyPositionFolders.has(entry)) {
          await rm(fullPath, { recursive: true, force: true });
          logger.info('Removed legacy position folder', { path: fullPath });
        } else {
          await cleanPositionFolders(fullPath);
        }
      }
    } catch (err) {
      logger.error('Error scanning folder during cleanup', { path: fullPath, error: String(err) });
    }
  }
}

await cleanPositionFolders(rawImagesRoot);
logger.info('Legacy data cleanup completed.');
