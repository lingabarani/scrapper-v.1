import type { MetadataRecord } from '../types/metadata.js';
import { writePortalMetadata } from '../shared/metadataWriter.js';

export async function writeMetadata(portal: string, records: MetadataRecord[], week: string): Promise<void> {
  await writePortalMetadata(portal, week, records);
}
