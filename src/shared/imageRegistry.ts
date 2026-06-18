import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface ImageRegistryEntry {
  image_id: string;
  sha256: string;
  first_seen_week: string;
  first_seen_portal: string;
  first_seen_image_url: string;
  original_local_path: string;
  original_s3_key: string;
  first_seen_timestamp: string;
}

export interface ImageRegistry {
  version: 1;
  images: Record<string, ImageRegistryEntry>;
}

let registryCache: ImageRegistry | undefined;

export async function lookupImage(imageHash: string): Promise<ImageRegistryEntry | undefined> {
  const registry = await loadRegistry();
  return registry.images[imageHash];
}

export async function addImageToRegistry(entry: ImageRegistryEntry): Promise<void> {
  const registry = await loadRegistry();
  if (!registry.images[entry.sha256]) {
    registry.images[entry.sha256] = entry;
    await saveRegistry(registry);
  }
}

async function loadRegistry(): Promise<ImageRegistry> {
  if (registryCache) return registryCache;
  try {
    const parsed = JSON.parse(await readFile(registryPath(), 'utf8')) as Partial<ImageRegistry>;
    registryCache = {
      version: 1,
      images: normalizeEntries(parsed.images ?? {}),
    };
    await saveRegistry(registryCache);
  } catch (error) {
    if (!isMissingFileError(error)) {
      throw new Error(`Unable to load image registry at ${registryPath()}: ${error instanceof Error ? error.message : String(error)}`);
    }
    registryCache = { version: 1, images: {} };
  }
  return registryCache;
}

async function saveRegistry(registry: ImageRegistry): Promise<void> {
  await mkdir(path.dirname(registryPath()), { recursive: true });
  await writeFile(registryPath(), `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
}

function normalizeEntries(entries: Record<string, unknown>): Record<string, ImageRegistryEntry> {
  return Object.fromEntries(
    Object.entries(entries).map(([hash, value]) => {
      const raw = value as Partial<ImageRegistryEntry> & Record<string, unknown>;
      const sha256 = String(raw.sha256 ?? raw.image_id ?? hash);
      return [
        sha256,
        {
          image_id: String(raw.image_id ?? sha256),
          sha256,
          first_seen_week: String(raw.first_seen_week ?? ''),
          first_seen_portal: String(raw.first_seen_portal ?? raw.portal ?? ''),
          first_seen_image_url: String(raw.first_seen_image_url ?? raw.image_url ?? ''),
          original_local_path: String(raw.original_local_path ?? raw.local_file_path ?? ''),
          original_s3_key: String(raw.original_s3_key ?? raw.s3_image_key ?? ''),
          first_seen_timestamp: String(raw.first_seen_timestamp ?? raw.first_seen_at ?? ''),
        },
      ];
    }),
  );
}

function registryPath(): string {
  return path.resolve(process.cwd(), 'data', 'index', 'image_registry.json');
}

function isMissingFileError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && String((error as { code?: unknown }).code) === 'ENOENT');
}
