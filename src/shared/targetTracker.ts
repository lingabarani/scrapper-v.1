import type { Category, MetadataRecord, Position, Subcategory } from '../types/metadata.js';
import { sanitizeCategory } from './categorySanitizer.js';

export const targetTotalDefault = 300;

export const targetBuckets = [
  'men_clothes',
  'women_clothes',
  'kids_clothes',
] as const;

export type TargetBucket = (typeof targetBuckets)[number];
export type NonTargetBucket = 'other' | 'unknown';
export type AnyTargetBucket = TargetBucket | NonTargetBucket;

export interface PortalTargetProgress {
  portal: string;
  target_total: number;
  valid_in_scope_count: number;
  failed_count: number;
  skipped_duplicate_count: number;
  bucket_counts: Record<TargetBucket, number>;
}

export interface PortalTargetTracker {
  progress: PortalTargetProgress;
  update(record: MetadataRecord): void;
  isComplete(): boolean;
}

export function createPortalTargetTracker(portal: string, targetTotal = targetTotalDefault): PortalTargetTracker {
  const progress: PortalTargetProgress = {
    portal,
    target_total: targetTotal,
    valid_in_scope_count: 0,
    failed_count: 0,
    skipped_duplicate_count: 0,
    bucket_counts: emptyBucketCounts(),
  };

  return {
    progress,
    update(record) {
      if (record.download_status === 'failed') progress.failed_count += 1;
      if (isDuplicateStatus(record.download_status)) progress.skipped_duplicate_count += 1;
      const bucket = record.target_bucket ?? 'unknown';
      if (isSuccessfulInScopeRecord(record)) {
        progress.valid_in_scope_count += 1;
        if (isTargetBucket(bucket)) {
          progress.bucket_counts[bucket] += 1;
        }
      }
    },
    isComplete() {
      return progress.valid_in_scope_count >= progress.target_total;
    },
  };
}

export function emptyBucketCounts(): Record<TargetBucket, number> {
  return Object.fromEntries(targetBuckets.map((bucket) => [bucket, 0])) as Record<TargetBucket, number>;
}

export function targetBucketFor(category: Category, position: Position, subcategory: Subcategory): AnyTargetBucket {
  const sanitized = sanitizeCategory(category);
  return (isTargetBucket(sanitized) ? sanitized : 'unknown') as AnyTargetBucket;
}

export function inScopeForTrendAnalysis(category: Category, position: Position, subcategory: Subcategory): boolean {
  return isTargetBucket(sanitizeCategory(category));
}

export function isSuccessfulInScopeRecord(record: MetadataRecord): boolean {
  return (
    record.download_status === 'success' &&
    Boolean(record.local_file_path) &&
    record.in_scope_for_trend_analysis !== false &&
    record.counted_toward_portal_target !== false
  );
}

export function isDuplicateStatus(status: MetadataRecord['download_status']): boolean {
  return status === 'skipped_duplicate' || status === 'skipped_duplicate_current_run' || status === 'skipped_previous_week_duplicate';
}

export function isTargetBucket(bucket: string): bucket is TargetBucket {
  return (targetBuckets as readonly string[]).includes(bucket);
}
